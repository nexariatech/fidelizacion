import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "../db/client";
import { branches, customers, loyaltyPrograms, merchants, rewards, staffAssignments, staffUsers } from "../db/schema";
import { hasPermission, requireOwner, type StaffContext } from "../auth/context";
import { findAuthUserIdByEmail } from "../auth/identity";
import { isValidCuit } from "../domain/cuit";
import { DomainError } from "../domain/errors";
import { parse } from "../domain/validation";
import { isMerchantCategory } from "@/lib/merchant-categories";
import { audit } from "./audit";

const ruleFields = {
  accrualBase: z.enum(["total", "eligible"]),
  pointsPerUnit: z.number().int().positive().max(1_000),
  unitAmountCents: z.number().int().positive(),
};

// La persona debe haberse registrado antes como personal (/registro/comercio);
// así no hace falta la clave de servicio de Supabase para crear cuentas. Una
// cuenta de cliente no se convierte en personal.
export async function ensureStaffUser(tx: Tx, email: string) {
  const normalized = email.trim().toLowerCase();
  const authUserId = await findAuthUserIdByEmail(tx, normalized);
  if (!authUserId) {
    throw new DomainError("not_found", "No existe una cuenta con ese email. Debe registrarse primero como personal de comercio.");
  }
  const [customer] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.authUserId, authUserId));
  if (customer) {
    throw new DomainError("account_type_conflict", "Ese email es de una cuenta de cliente. El empleado debe registrarse como personal con otro email.");
  }
  await tx
    .insert(staffUsers)
    .values({ authUserId, email: normalized, fullName: normalized.split("@")[0] })
    .onConflictDoNothing();
  const [user] = await tx.select().from(staffUsers).where(eq(staffUsers.authUserId, authUserId));
  return user;
}

// Datos fiscales y rubro: obligatorios al dar de alta un comercio.
export const merchantIdentityFields = {
  legalName: z.string().trim().min(2).max(160),
  taxId: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .refine(isValidCuit, "El CUIT no es válido (revisá los 11 dígitos y el verificador)"),
  category: z.string().trim().refine(isMerchantCategory, "Elegí un rubro de la lista"),
};

const createMerchantInput = z.object({
  name: z.string().trim().min(2).max(120),
  ...merchantIdentityFields,
  slug: z.string().trim().regex(/^[a-z0-9-]{3,60}$/),
  branchName: z.string().trim().min(2).max(120),
  ownerEmail: z.email(),
  programName: z.string().trim().min(2).max(120),
  ...ruleFields,
});

// Alta de comercio por el administrador de plataforma: comercio, programa,
// primera sucursal y dueño.
export async function createMerchant(db: Db, ctx: StaffContext, rawInput: z.input<typeof createMerchantInput>) {
  if (!hasPermission(ctx, "admin.merchants")) throw new DomainError("forbidden");
  const input = parse(createMerchantInput, rawInput);

  return db.transaction(async (tx) => {
    const [sameTaxId] = await tx.select({ name: merchants.name }).from(merchants).where(eq(merchants.taxId, input.taxId));
    if (sameTaxId) throw new DomainError("duplicate_merchant", `Ese CUIT ya es de "${sameTaxId.name}".`);
    const [merchant] = await tx
      .insert(merchants)
      .values({ name: input.name, slug: input.slug, legalName: input.legalName, taxId: input.taxId, category: input.category })
      .onConflictDoNothing()
      .returning();
    if (!merchant) throw new DomainError("invalid_input", "Ese identificador de comercio ya existe");
    await tx.insert(loyaltyPrograms).values({
      merchantId: merchant.id,
      name: input.programName,
      accrualBase: input.accrualBase,
      pointsPerUnit: input.pointsPerUnit,
      unitAmountCents: input.unitAmountCents,
    });
    const [branch] = await tx.insert(branches).values({ merchantId: merchant.id, name: input.branchName }).returning();
    const owner = await ensureStaffUser(tx, input.ownerEmail);
    await tx.insert(staffAssignments).values({ staffUserId: owner.id, merchantId: merchant.id, role: "owner" });

    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "merchant.created",
      entityType: "merchant",
      entityId: merchant.id,
      data: { ownerEmail: owner.email, branchId: branch.id },
    });
    return { merchant, branch };
  });
}

const updateMerchantProfileInput = z.object({
  merchantId: z.uuid(),
  googleReviewsUrl: z.url({ protocol: /^https$/, error: "El link de reseñas debe empezar con https://" }).max(500).nullable(),
});

// Datos que completa el dueño por su cuenta (los fiscales los carga la plataforma).
export async function updateMerchantProfile(db: Db, ctx: StaffContext, rawInput: z.input<typeof updateMerchantProfileInput>) {
  const input = parse(updateMerchantProfileInput, rawInput);
  requireOwner(ctx, input.merchantId);
  return db.transaction(async (tx) => {
    const [merchant] = await tx
      .update(merchants)
      .set({ googleReviewsUrl: input.googleReviewsUrl })
      .where(eq(merchants.id, input.merchantId))
      .returning();
    await audit(tx, {
      merchantId: input.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "merchant.profile_updated",
      entityType: "merchant",
      entityId: input.merchantId,
      data: { googleReviewsUrl: input.googleReviewsUrl },
    });
    return merchant;
  });
}

const updateProgramInput = z.object({
  merchantId: z.uuid(),
  name: z.string().trim().min(2).max(120),
  active: z.boolean(),
  ...ruleFields,
});

export async function updateProgram(db: Db, ctx: StaffContext, rawInput: z.input<typeof updateProgramInput>) {
  const input = parse(updateProgramInput, rawInput);
  requireOwner(ctx, input.merchantId);
  return db.transaction(async (tx) => {
    const { merchantId, ...values } = input;
    const [program] = await tx
      .update(loyaltyPrograms)
      .set(values)
      .where(eq(loyaltyPrograms.merchantId, merchantId))
      .returning();
    await audit(tx, {
      merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "program.updated",
      entityType: "loyalty_program",
      entityId: program.id,
      data: values,
    });
    return program;
  });
}

const createBranchInput = z.object({
  merchantId: z.uuid(),
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(200).nullish(),
});

export async function createBranch(db: Db, ctx: StaffContext, rawInput: z.input<typeof createBranchInput>) {
  const input = parse(createBranchInput, rawInput);
  requireOwner(ctx, input.merchantId);
  return db.transaction(async (tx) => {
    const [branch] = await tx
      .insert(branches)
      .values({ merchantId: input.merchantId, name: input.name, address: input.address ?? null })
      .returning();
    await audit(tx, {
      merchantId: input.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "branch.created",
      entityType: "branch",
      entityId: branch.id,
    });
    return branch;
  });
}

const assignEmployeeInput = z.object({
  merchantId: z.uuid(),
  branchId: z.uuid(),
  email: z.email(),
});

export async function assignEmployee(db: Db, ctx: StaffContext, rawInput: z.input<typeof assignEmployeeInput>) {
  const input = parse(assignEmployeeInput, rawInput);
  requireOwner(ctx, input.merchantId);
  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select()
      .from(branches)
      .where(and(eq(branches.id, input.branchId), eq(branches.merchantId, input.merchantId)));
    if (!branch) throw new DomainError("not_found", "Sucursal no encontrada");
    const user = await ensureStaffUser(tx, input.email);
    const [assignment] = await tx
      .insert(staffAssignments)
      .values({ staffUserId: user.id, merchantId: input.merchantId, branchId: branch.id, role: "employee" })
      .onConflictDoNothing()
      .returning();
    await audit(tx, {
      merchantId: input.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "staff.assigned",
      entityType: "staff_user",
      entityId: user.id,
      data: { branchId: branch.id },
    });
    return assignment ?? null;
  });
}

const createRewardInput = z.object({
  merchantId: z.uuid(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullish(),
  pointsCost: z.number().int().positive(),
  imagePath: z.string().max(300).nullish(),
});

export async function createReward(db: Db, ctx: StaffContext, rawInput: z.input<typeof createRewardInput>) {
  const input = parse(createRewardInput, rawInput);
  requireOwner(ctx, input.merchantId);
  return db.transaction(async (tx) => {
    const [reward] = await tx
      .insert(rewards)
      .values({ ...input, description: input.description ?? null, imagePath: input.imagePath ?? null })
      .returning();
    await audit(tx, {
      merchantId: input.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "reward.created",
      entityType: "reward",
      entityId: reward.id,
      data: { pointsCost: input.pointsCost, withImage: Boolean(input.imagePath) },
    });
    return reward;
  });
}

const setRewardImageInput = z.object({ rewardId: z.uuid(), imagePath: z.string().max(300).nullable() });

// Cambia o quita la foto de una recompensa. Devuelve la ruta anterior para que
// quien llama borre ese archivo. La ruta nueva debe estar bajo el comercio dueño.
export async function setRewardImage(db: Db, ctx: StaffContext, rawInput: z.input<typeof setRewardImageInput>) {
  const input = parse(setRewardImageInput, rawInput);
  return db.transaction(async (tx) => {
    const [reward] = await tx.select().from(rewards).where(eq(rewards.id, input.rewardId));
    if (!reward) throw new DomainError("not_found");
    requireOwner(ctx, reward.merchantId);
    if (input.imagePath !== null && !input.imagePath.startsWith(`recompensas/${reward.merchantId}/`)) {
      throw new DomainError("invalid_input");
    }
    await tx.update(rewards).set({ imagePath: input.imagePath }).where(eq(rewards.id, reward.id));
    await audit(tx, {
      merchantId: reward.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "reward.image_changed",
      entityType: "reward",
      entityId: reward.id,
      data: { removed: input.imagePath === null },
    });
    return { previousPath: reward.imagePath };
  });
}

const setRewardActiveInput = z.object({ rewardId: z.uuid(), active: z.boolean() });

export async function setRewardActive(db: Db, ctx: StaffContext, rawInput: z.input<typeof setRewardActiveInput>) {
  const input = parse(setRewardActiveInput, rawInput);
  return db.transaction(async (tx) => {
    const [reward] = await tx.select().from(rewards).where(eq(rewards.id, input.rewardId));
    if (!reward) throw new DomainError("not_found");
    requireOwner(ctx, reward.merchantId);
    const [updated] = await tx
      .update(rewards)
      .set({ active: input.active })
      .where(eq(rewards.id, reward.id))
      .returning();
    await audit(tx, {
      merchantId: reward.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: input.active ? "reward.activated" : "reward.deactivated",
      entityType: "reward",
      entityId: reward.id,
    });
    return updated;
  });
}
