import { and, eq, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "../../db/client";
import { branches, contracts, loyaltyPrograms, merchants, sellerAssignments, staffAssignments } from "../../db/schema";
import { hasPermission, type StaffContext } from "../../auth/context";
import { isValidCuit } from "../../domain/cuit";
import { DomainError } from "../../domain/errors";
import { parse } from "../../domain/validation";
import { audit } from "../audit";
import { ensureStaffUser, merchantIdentityFields } from "../management";
import { DEFAULT_PROGRAM, slugify } from "../staff-accounts";
import { requireAssignableSeller, requireMerchantAccess } from "./access";
import { notifyStaff } from "./notifications";
import { isMerchantCategory } from "@/lib/merchant-categories";

export const commercialStatuses = ["potential", "negotiating", "contracted", "active", "suspended", "terminated"] as const;
export type CommercialStatus = (typeof commercialStatuses)[number];

// "20-12345678-3" → "20123456783"; vacío → null.
export function normalizeTaxId(raw: string | null | undefined) {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits || null;
}

// Para comparar teléfonos: solo los últimos 8 dígitos (evita +54 9 11 / 011).
export function phoneKey(raw: string | null | undefined) {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-8) : null;
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

const commonFields = {
  name: z.string().trim().min(2).max(120),
  address: optionalText(200),
  city: optionalText(80),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  contactName: optionalText(120),
  contactPhone: optionalText(40),
  contactEmail: z
    .union([z.email(), z.literal("")])
    .nullish()
    .transform((v) => v || null),
  notes: optionalText(2000),
};

const cuitMessage = "El CUIT no es válido (revisá los 11 dígitos y el verificador)";

// Alta de prospecto: razón social, CUIT y rubro son opcionales (el vendedor
// puede no tenerlos aún), pero si se cargan se validan igual que en el alta operativa.
const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const createFields = {
  ...commonFields,
  legalName: z.preprocess(emptyToUndefined, merchantIdentityFields.legalName.optional()),
  taxId: z.preprocess(emptyToUndefined, merchantIdentityFields.taxId.optional()),
  category: z.preprocess(emptyToUndefined, merchantIdentityFields.category.optional()),
};

// Edición: un campo ausente (undefined) conserva el valor actual. Los comercios
// anteriores a estas reglas pueden tener CUIT, razón social o rubro vacíos o
// fuera de la lista; se aceptan mientras no se cambien (ver resolveFiscalFields).
const updateFields = {
  ...commonFields,
  legalName: z.string().trim().max(160).nullish(),
  taxId: z.string().nullish(),
  category: z.string().trim().max(80).nullish(),
};

export type DuplicateCandidate = { id: string; name: string; reason: string; mine: boolean };

// Posibles duplicados: mismo CUIT, mismo teléfono de contacto o mismo nombre
// y dirección (sin mayúsculas, tildes ni espacios extra).
export async function findDuplicateMerchants(
  tx: Db | Tx,
  ctx: StaffContext,
  input: { name: string; address?: string | null; taxId?: string | null; contactPhone?: string | null },
  exceptId?: string,
): Promise<DuplicateCandidate[]> {
  const phone = phoneKey(input.contactPhone);
  const conditions = [
    input.taxId ? eq(merchants.taxId, input.taxId) : undefined,
    phone ? sql`right(regexp_replace(coalesce(${merchants.contactPhone}, ''), '\\D', '', 'g'), 8) = ${phone}` : undefined,
    input.address
      ? and(
          sql`lower(trim(${merchants.name})) = lower(trim(${input.name}))`,
          sql`lower(regexp_replace(coalesce(${merchants.address}, ''), '\\s+', ' ', 'g')) = lower(regexp_replace(${input.address.trim()}, '\\s+', ' ', 'g'))`,
        )
      : undefined,
  ].filter(Boolean);
  if (conditions.length === 0) return [];
  const rows = await tx
    .select({
      id: merchants.id,
      name: merchants.name,
      taxId: merchants.taxId,
      contactPhone: merchants.contactPhone,
      mine: sql<boolean>`exists (select 1 from ${sellerAssignments} sa where sa.merchant_id = "merchants"."id" and sa.seller_id = ${ctx.staffUserId} and sa.revoked_at is null)`,
    })
    .from(merchants)
    .where(and(or(...conditions), exceptId ? ne(merchants.id, exceptId) : undefined))
    .limit(5);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    mine: r.mine,
    reason:
      input.taxId && r.taxId === input.taxId
        ? "mismo CUIT"
        : phone && phoneKey(r.contactPhone) === phone
          ? "mismo teléfono"
          : "mismo nombre y dirección",
  }));
}

async function uniqueSlug(tx: Tx, name: string) {
  const base = slugify(name) || "comercio";
  for (let attempt = 0; attempt < 6; attempt++) {
    const slug = attempt === 0 ? base : `${base.slice(0, 54)}-${Math.random().toString(36).slice(2, 7)}`;
    const [taken] = await tx.select({ id: merchants.id }).from(merchants).where(eq(merchants.slug, slug));
    if (!taken) return slug;
  }
  throw new Error("No se pudo generar un identificador para el comercio");
}

const createProspectInput = z.object({
  ...createFields,
  commercialStatus: z.enum(["potential", "negotiating"]).default("potential"),
  // Solo admin: vendedor titular (si lo carga un vendedor, es él) y zona.
  titularSellerId: z.uuid().nullish(),
  zoneId: z.uuid().nullish(),
  // Solo admin: crear aunque haya posibles duplicados.
  allowDuplicate: z.boolean().default(false),
});

// Alta de un comercio potencial (prospecto) por un vendedor o el admin. Un
// vendedor puede cargar comercios que no están en su lista: queda como titular.
// Si el comercio ya existe, se bloquea y solo se muestra el nombre.
export async function createProspect(db: Db, ctx: StaffContext, rawInput: z.input<typeof createProspectInput>) {
  const isAdmin = hasPermission(ctx, "admin.merchants");
  if (!isAdmin && !hasPermission(ctx, "merchants.create")) throw new DomainError("forbidden");
  const input = parse(createProspectInput, rawInput);
  if ((input.lat == null) !== (input.lng == null)) throw new DomainError("invalid_input", "Ubicación incompleta");

  return db.transaction(async (tx) => {
    const duplicates = await findDuplicateMerchants(tx, ctx, input);
    if (duplicates.length > 0 && !(isAdmin && input.allowDuplicate)) {
      const d = duplicates[0];
      throw new DomainError(
        "duplicate_merchant",
        d.mine
          ? `Ya existe "${d.name}" (${d.reason}) y está en tu cartera.`
          : `Ya existe "${d.name}" (${d.reason}). Pedile al administrador que te lo asigne o autorice.`,
      );
    }
    const titularId = isAdmin ? (input.titularSellerId ?? null) : ctx.staffUserId;
    if (titularId && titularId !== ctx.staffUserId) await requireAssignableSeller(tx, titularId);

    const [merchant] = await tx
      .insert(merchants)
      .values({
        name: input.name,
        slug: await uniqueSlug(tx, input.name),
        commercialStatus: input.commercialStatus,
        legalName: input.legalName,
        taxId: input.taxId,
        category: input.category,
        address: input.address,
        city: input.city,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        zoneId: isAdmin ? (input.zoneId ?? null) : null,
        contactName: input.contactName,
        contactPhone: input.contactPhone,
        contactEmail: input.contactEmail,
        notes: input.notes,
        createdByStaffId: ctx.staffUserId,
      })
      .returning();
    if (titularId) {
      await tx.insert(sellerAssignments).values({
        merchantId: merchant.id,
        sellerId: titularId,
        kind: "titular",
        reason: titularId === ctx.staffUserId ? "Alta del comercio" : "Asignado en el alta",
        createdBy: ctx.staffUserId,
      });
      if (titularId !== ctx.staffUserId) {
        await notifyStaff(tx, [titularId], {
          type: "assignment",
          title: `Te asignaron ${merchant.name}`,
          body: "Sos el vendedor titular.",
          link: `/vendedor/comercios/${merchant.id}`,
        });
      }
    }
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "merchant.prospect_created",
      entityType: "merchant",
      entityId: merchant.id,
      data: { ...input, allowDuplicate: undefined, titularSellerId: titularId, duplicates: duplicates.map((d) => d.id) },
    });
    return merchant;
  });
}

const updateMerchantInput = z.object({
  merchantId: z.uuid(),
  ...updateFields,
  zoneId: z.uuid().nullish(),
});

type MerchantRow = typeof merchants.$inferSelect;

// Razón social, CUIT y rubro de una edición. Ausente = sin cambios. Vaciar un
// dato que ya estaba cargado no se permite; uno que nunca se cargó (comercio
// anterior a estas reglas) puede seguir vacío. Rubro: de la lista, o el que ya tenía.
export function resolveFiscalFields(
  merchant: Pick<MerchantRow, "legalName" | "taxId" | "category">,
  input: { legalName?: string | null; taxId?: string | null; category?: string | null },
) {
  const legalName = input.legalName === undefined ? merchant.legalName : input.legalName?.trim() || null;
  if (legalName === null && merchant.legalName !== null) throw new DomainError("invalid_input", "La razón social es obligatoria.");

  const taxId = input.taxId === undefined ? merchant.taxId : normalizeTaxId(input.taxId);
  if (taxId === null && merchant.taxId !== null) throw new DomainError("invalid_input", "El CUIT es obligatorio.");
  if (taxId !== null && taxId !== merchant.taxId && !isValidCuit(taxId)) throw new DomainError("invalid_input", cuitMessage);

  const category = input.category === undefined ? merchant.category : input.category?.trim() || null;
  if (category === null && merchant.category !== null) throw new DomainError("invalid_input", "Elegí un rubro de la lista.");
  if (category !== null && category !== merchant.category && !isMerchantCategory(category)) {
    throw new DomainError("invalid_input", "Elegí un rubro de la lista.");
  }
  return { legalName, taxId, category };
}

// Vendedor de la cartera: contacto, dirección, ubicación, rubro y notas.
// Nombre, razón social, CUIT y zona son datos sensibles: solo el admin.
export async function updateMerchantInfo(db: Db, ctx: StaffContext, rawInput: z.input<typeof updateMerchantInput>) {
  const input = parse(updateMerchantInput, rawInput);
  if ((input.lat == null) !== (input.lng == null)) throw new DomainError("invalid_input", "Ubicación incompleta");
  return db.transaction(async (tx) => {
    const { access, merchant } = await requireMerchantAccess(tx, ctx, input.merchantId, "merchants.edit");
    const isAdmin = access === "admin";
    const fiscal = resolveFiscalFields(merchant, input);
    if (!isAdmin && (input.name !== merchant.name || fiscal.taxId !== merchant.taxId || fiscal.legalName !== merchant.legalName)) {
      throw new DomainError("forbidden", "El nombre, la razón social y el CUIT solo los cambia el administrador.");
    }
    if (fiscal.taxId && fiscal.taxId !== merchant.taxId) {
      const dup = await findDuplicateMerchants(tx, ctx, { name: input.name, taxId: fiscal.taxId }, merchant.id);
      if (dup.length > 0) throw new DomainError("duplicate_merchant", `Ese CUIT ya es de "${dup[0].name}".`);
    }
    const values = {
      name: input.name,
      legalName: fiscal.legalName,
      taxId: fiscal.taxId,
      category: fiscal.category,
      address: input.address,
      city: input.city,
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      contactName: input.contactName,
      contactPhone: input.contactPhone,
      contactEmail: input.contactEmail,
      notes: input.notes,
      ...(isAdmin ? { zoneId: input.zoneId ?? null } : {}),
    };
    const [updated] = await tx.update(merchants).set(values).where(eq(merchants.id, merchant.id)).returning();
    const changed = Object.fromEntries(
      Object.entries(values)
        .filter(([k, v]) => merchant[k as keyof typeof merchant] !== v)
        .map(([k, v]) => [k, { before: merchant[k as keyof typeof merchant], after: v }]),
    );
    if (Object.keys(changed).length > 0) {
      await audit(tx, {
        merchantId: merchant.id,
        actorType: "staff",
        actorId: ctx.staffUserId,
        action: "merchant.updated",
        entityType: "merchant",
        entityId: merchant.id,
        data: changed,
      });
    }
    return updated;
  });
}

// El operativo acompaña al comercial: suspendido o de baja no opera.
function operationalStatusFor(status: CommercialStatus) {
  return status === "suspended" || status === "terminated" ? ("suspended" as const) : ("active" as const);
}

const setStatusInput = z.object({
  merchantId: z.uuid(),
  status: z.enum(commercialStatuses),
  reason: z.string().trim().max(500).nullish(),
});

// Vendedor: solo entre potencial y en negociación. Admin: cualquier estado.
export async function setCommercialStatus(db: Db, ctx: StaffContext, rawInput: z.input<typeof setStatusInput>) {
  const input = parse(setStatusInput, rawInput);
  return db.transaction(async (tx) => {
    const { access, merchant } = await requireMerchantAccess(tx, ctx, input.merchantId, "merchants.edit");
    const sellerAllowed = ["potential", "negotiating"];
    if (access !== "admin" && (!sellerAllowed.includes(input.status) || !sellerAllowed.includes(merchant.commercialStatus))) {
      throw new DomainError("forbidden", "Ese cambio de estado lo hace el administrador.");
    }
    if (input.status === "active") {
      const [program] = await tx.select({ id: loyaltyPrograms.id }).from(loyaltyPrograms).where(eq(loyaltyPrograms.merchantId, merchant.id));
      if (!program) throw new DomainError("invalid_input", "Para activarlo usá \"Activar comercio\" (crea el programa, la sucursal y el dueño).");
    }
    if (merchant.commercialStatus === input.status) return merchant;
    const [updated] = await tx
      .update(merchants)
      .set({ commercialStatus: input.status, status: operationalStatusFor(input.status) })
      .where(eq(merchants.id, merchant.id))
      .returning();
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "merchant.status_changed",
      entityType: "merchant",
      entityId: merchant.id,
      data: { before: merchant.commercialStatus, after: input.status, reason: input.reason ?? null },
    });
    return updated;
  });
}

// Cambio de estado comercial dentro de otra operación (contrataciones).
export async function moveCommercialStatus(tx: Tx, ctx: StaffContext, merchantId: string, status: CommercialStatus, reason: string) {
  const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, merchantId)).for("update");
  if (!merchant || merchant.commercialStatus === status) return;
  await tx
    .update(merchants)
    .set({ commercialStatus: status, status: operationalStatusFor(status) })
    .where(eq(merchants.id, merchantId));
  await audit(tx, {
    merchantId,
    actorType: "staff",
    actorId: ctx.staffUserId,
    action: "merchant.status_changed",
    entityType: "merchant",
    entityId: merchantId,
    data: { before: merchant.commercialStatus, after: status, reason },
  });
}

const activateInput = z.object({
  merchantId: z.uuid(),
  ownerEmail: z.email(),
  branchName: z.string().trim().min(2).max(120),
  programName: z.string().trim().min(2).max(120),
  accrualBase: z.enum(["total", "eligible"]).default("total"),
  pointsPerUnit: z.number().int().positive().max(1_000).default(DEFAULT_PROGRAM.pointsPerUnit),
  unitAmountCents: z.number().int().positive().default(DEFAULT_PROGRAM.unitAmountCents),
});

// Pasa un comercio contratado a operar: crea programa, primera sucursal y
// asigna al dueño (que debe haberse registrado como personal). Marca activa la
// contratación validada más reciente.
export async function activateMerchant(db: Db, ctx: StaffContext, rawInput: z.input<typeof activateInput>) {
  if (!hasPermission(ctx, "admin.merchants")) throw new DomainError("forbidden");
  const input = parse(activateInput, rawInput);
  return db.transaction(async (tx) => {
    const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, input.merchantId)).for("update");
    if (!merchant) throw new DomainError("not_found");
    const [existing] = await tx.select({ id: loyaltyPrograms.id }).from(loyaltyPrograms).where(eq(loyaltyPrograms.merchantId, merchant.id));
    if (existing) throw new DomainError("invalid_input", "Este comercio ya tiene programa de puntos.");

    await tx.insert(loyaltyPrograms).values({
      merchantId: merchant.id,
      name: input.programName,
      accrualBase: input.accrualBase,
      pointsPerUnit: input.pointsPerUnit,
      unitAmountCents: input.unitAmountCents,
    });
    const [branch] = await tx
      .insert(branches)
      .values({ merchantId: merchant.id, name: input.branchName, address: merchant.address })
      .returning();
    const owner = await ensureStaffUser(tx, input.ownerEmail);
    await tx
      .insert(staffAssignments)
      .values({ staffUserId: owner.id, merchantId: merchant.id, role: "owner" })
      .onConflictDoNothing();
    await tx
      .update(merchants)
      .set({ commercialStatus: "active", status: "active" })
      .where(eq(merchants.id, merchant.id));
    await tx
      .update(contracts)
      .set({ activatedAt: new Date() })
      .where(and(eq(contracts.merchantId, merchant.id), eq(contracts.status, "active"), sql`${contracts.activatedAt} is null`));
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "merchant.activated",
      entityType: "merchant",
      entityId: merchant.id,
      data: { ownerEmail: owner.email, branchId: branch.id, before: merchant.commercialStatus },
    });
    return { merchant, branch };
  });
}
