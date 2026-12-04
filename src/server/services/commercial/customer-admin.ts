import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db/client";
import { customers } from "../../db/schema";
import { requirePermission, type StaffContext } from "../../auth/context";
import { dniSchema } from "../../domain/dni";
import { DomainError } from "../../domain/errors";
import { parse } from "../../domain/validation";
import { audit } from "../audit";
import { mapUniqueViolation } from "../customers";

const updateInput = z.object({
  customerId: z.uuid(),
  fullName: z.string().trim().min(2).max(120),
  dni: dniSchema,
  email: z
    .union([z.email(), z.literal("")])
    .nullish()
    .transform((v) => (v ? v.trim().toLowerCase() : null)),
  phone: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((v) => v || null),
});

// Corrección de datos de un cliente por el admin (incidencias: DNI mal cargado
// en caja, email equivocado). El DNI sigue siendo único global.
export async function adminUpdateCustomer(db: Db, ctx: StaffContext, rawInput: z.input<typeof updateInput>) {
  requirePermission(ctx, "admin.customers");
  const input = parse(updateInput, rawInput);
  return db
    .transaction(async (tx) => {
      const [customer] = await tx.select().from(customers).where(eq(customers.id, input.customerId)).for("update");
      if (!customer) throw new DomainError("not_found");
      const { customerId, ...values } = input;
      const [updated] = await tx.update(customers).set(values).where(eq(customers.id, customerId)).returning();
      const changed = Object.fromEntries(
        Object.entries(values)
          .filter(([k, v]) => customer[k as keyof typeof customer] !== v)
          .map(([k, v]) => [k, { before: customer[k as keyof typeof customer], after: v }]),
      );
      await audit(tx, {
        merchantId: null,
        actorType: "staff",
        actorId: ctx.staffUserId,
        action: "customer.updated",
        entityType: "customer",
        entityId: customer.id,
        data: changed,
      });
      return updated;
    })
    .catch(mapUniqueViolation);
}

const statusInput = z.object({
  customerId: z.uuid(),
  status: z.enum(["active", "blocked"]),
  reason: z.string().trim().min(2).max(500),
});

// Bloqueado: la caja no le suma ni le canjea. Sus puntos y su historial quedan.
export async function setCustomerStatus(db: Db, ctx: StaffContext, rawInput: z.input<typeof statusInput>) {
  requirePermission(ctx, "admin.customers");
  const input = parse(statusInput, rawInput);
  return db.transaction(async (tx) => {
    const [customer] = await tx.select().from(customers).where(eq(customers.id, input.customerId)).for("update");
    if (!customer) throw new DomainError("not_found");
    if (customer.status === input.status) return customer;
    const [updated] = await tx.update(customers).set({ status: input.status }).where(eq(customers.id, customer.id)).returning();
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: input.status === "blocked" ? "customer.blocked" : "customer.unblocked",
      entityType: "customer",
      entityId: customer.id,
      data: { reason: input.reason },
    });
    return updated;
  });
}
