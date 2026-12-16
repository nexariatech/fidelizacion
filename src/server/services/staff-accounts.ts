import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { branches, customers, loyaltyPrograms, merchants, staffAssignments, staffInvitations, staffUsers } from "../db/schema";
import { loadStaffContext } from "../auth/context";
import { DomainError } from "../domain/errors";
import { parse } from "../domain/validation";
import { audit } from "./audit";
import { merchantIdentityFields } from "./management";

// "Café Central" → "cafe-central"
export function slugify(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

// Programa inicial de un comercio que se registra solo: 1 punto cada $100.
// El dueño lo ajusta después desde su panel.
export const DEFAULT_PROGRAM = { pointsPerUnit: 1, unitAmountCents: 10_000 } as const;

const registerStaffInput = z.object({
  authUserId: z.uuid(),
  email: z.email(),
  fullName: z.string().trim().min(2).max(120),
  // Sin comercio: cuenta de personal que espera una asignación (no sale del alta
  // libre: ahí solo se registran dueños).
  merchant: z
    .object({
      name: z.string().trim().min(2).max(120),
      branchName: z.string().trim().min(2).max(120),
      ...merchantIdentityFields,
    })
    .nullish(),
});

// Alta de personal, separada de la de clientes: crea la cuenta de personal y,
// si es dueño, su comercio con programa y primera sucursal. Repetirla no hace
// nada. Una cuenta que ya es cliente no puede ser personal.
export async function registerStaffAccount(db: Db, rawInput: z.input<typeof registerStaffInput>) {
  const input = parse(registerStaffInput, rawInput);
  await db.transaction(async (tx) => {
    const [customer] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.authUserId, input.authUserId));
    if (customer) throw new DomainError("account_type_conflict");

    const [user] = await tx
      .insert(staffUsers)
      .values({ authUserId: input.authUserId, email: input.email.toLowerCase(), fullName: input.fullName })
      .onConflictDoNothing()
      .returning();
    if (!user || !input.merchant) return;

    const [sameTaxId] = await tx.select({ name: merchants.name }).from(merchants).where(eq(merchants.taxId, input.merchant.taxId));
    if (sameTaxId) throw new DomainError("duplicate_merchant", "Ese CUIT ya está registrado en otro comercio.");

    const base = slugify(input.merchant.name) || "comercio";
    let merchant: typeof merchants.$inferSelect | undefined;
    for (let attempt = 0; attempt < 5 && !merchant; attempt++) {
      const slug = attempt === 0 ? base : `${base.slice(0, 54)}-${Math.random().toString(36).slice(2, 7)}`;
      [merchant] = await tx
        .insert(merchants)
        .values({
          name: input.merchant.name,
          slug,
          legalName: input.merchant.legalName,
          taxId: input.merchant.taxId,
          category: input.merchant.category,
        })
        .onConflictDoNothing()
        .returning();
    }
    if (!merchant) throw new Error("No se pudo generar un identificador para el comercio");

    await tx.insert(loyaltyPrograms).values({ merchantId: merchant.id, name: `Puntos ${merchant.name}`, ...DEFAULT_PROGRAM });
    const [branch] = await tx.insert(branches).values({ merchantId: merchant.id, name: input.merchant.branchName }).returning();
    await tx.insert(staffAssignments).values({ staffUserId: user.id, merchantId: merchant.id, role: "owner" });
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: user.id,
      action: "merchant.self_registered",
      entityType: "merchant",
      entityId: merchant.id,
      data: { branchId: branch.id },
    });
  });
  return loadStaffContext(db, input.authUserId);
}

// Primer ingreso de un vendedor o administrador invitado: crea su cuenta de
// personal con el rol de la invitación. Devuelve null si no hay invitación
// pendiente para ese email o si la cuenta ya es de cliente.
export async function acceptStaffInvitation(db: Db, input: { authUserId: string; email: string }) {
  const email = input.email.trim().toLowerCase();
  const accepted = await db.transaction(async (tx) => {
    const [invitation] = await tx
      .select()
      .from(staffInvitations)
      .where(and(eq(staffInvitations.email, email), isNull(staffInvitations.acceptedAt)))
      .for("update");
    if (!invitation) return false;
    const [customer] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.authUserId, input.authUserId));
    if (customer) return false;
    const [user] = await tx
      .insert(staffUsers)
      .values({
        authUserId: input.authUserId,
        email,
        fullName: invitation.fullName,
        phone: invitation.phone,
        platformRole: invitation.platformRole,
      })
      .onConflictDoNothing()
      .returning();
    if (!user) return false;
    await tx.update(staffInvitations).set({ acceptedAt: new Date() }).where(eq(staffInvitations.id, invitation.id));
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: user.id,
      action: "staff.invitation_accepted",
      entityType: "staff_user",
      entityId: user.id,
      data: { platformRole: invitation.platformRole },
    });
    return true;
  });
  return accepted ? loadStaffContext(db, input.authUserId) : null;
}
