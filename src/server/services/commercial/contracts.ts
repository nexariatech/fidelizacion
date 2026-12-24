import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db/client";
import { contracts, loyaltyPrograms, merchantIncidents, plans } from "../../db/schema";
import { hasPermission, type StaffContext } from "../../auth/context";
import { DomainError } from "../../domain/errors";
import { parse } from "../../domain/validation";
import { audit } from "../audit";
import { afterContractTerminated } from "./billing";
import { todayAr } from "./period";
import { requireAssignableSeller, requireMerchantAccess } from "./access";
import { moveCommercialStatus } from "./merchants";
import { notifyAdmins, notifyStaff } from "./notifications";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

// ---------------------------------------------------------------------------
// Planes
// ---------------------------------------------------------------------------

const planInput = z.object({
  planId: z.uuid().nullish(),
  name: z.string().trim().min(2).max(80),
  description: optionalText(500),
  monthlyPriceCents: z.number().int().min(0),
  extraBranchPriceCents: z.number().int().min(0).default(0),
  active: z.boolean().default(true),
});

export async function savePlan(db: Db, ctx: StaffContext, rawInput: z.input<typeof planInput>) {
  if (!hasPermission(ctx, "admin.contracts")) throw new DomainError("forbidden");
  const input = parse(planInput, rawInput);
  return db.transaction(async (tx) => {
    const { planId, ...values } = input;
    const [before] = planId ? await tx.select().from(plans).where(eq(plans.id, planId)) : [];
    const [plan] = planId
      ? await tx.update(plans).set(values).where(eq(plans.id, planId)).returning()
      : await tx.insert(plans).values(values).onConflictDoNothing().returning();
    if (!plan) throw new DomainError("invalid_input", "Ya existe un plan con ese nombre.");
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: planId ? "plan.updated" : "plan.created",
      entityType: "plan",
      entityId: plan.id,
      data: { before: before ?? null, after: values },
    });
    return plan;
  });
}

// ---------------------------------------------------------------------------
// Contrataciones
// ---------------------------------------------------------------------------

const createInput = z.object({
  merchantId: z.uuid(),
  planId: z.uuid(),
  signedAt: z.iso.date(),
  branchCount: z.number().int().min(1).max(500).default(1),
  conditions: optionalText(2000),
  notes: optionalText(2000),
  // Solo admin: vendedor responsable distinto y precio distinto al del plan.
  sellerId: z.uuid().nullish(),
  monthlyPriceCents: z.number().int().min(0).nullish(),
});

export function contractPrice(plan: { monthlyPriceCents: number; extraBranchPriceCents: number }, branchCount: number) {
  return plan.monthlyPriceCents + plan.extraBranchPriceCents * Math.max(0, branchCount - 1);
}

// El vendedor carga la contratación concretada; queda pendiente de validación
// del admin. El comercio pasa a "contratado".
export async function createContract(db: Db, ctx: StaffContext, rawInput: z.input<typeof createInput>) {
  const input = parse(createInput, rawInput);
  return db.transaction(async (tx) => {
    const { access, merchant } = await requireMerchantAccess(tx, ctx, input.merchantId, "contracts.create", {
      adminPermission: "admin.contracts",
    });
    const isAdmin = access === "admin";
    if (!isAdmin && (input.sellerId || input.monthlyPriceCents != null)) {
      throw new DomainError("forbidden", "El vendedor y el precio especial los define el administrador.");
    }
    if (merchant.commercialStatus === "terminated") {
      throw new DomainError("invalid_input", "El comercio está dado de baja; el administrador debe reactivarlo primero.");
    }
    const [plan] = await tx.select().from(plans).where(eq(plans.id, input.planId));
    if (!plan || !plan.active) throw new DomainError("not_found", "Plan no disponible");
    const sellerId = input.sellerId ?? ctx.staffUserId;
    await requireAssignableSeller(tx, sellerId);
    if (input.signedAt > todayAr()) throw new DomainError("invalid_input", "La fecha de contratación no puede ser futura");

    const [contract] = await tx
      .insert(contracts)
      .values({
        merchantId: merchant.id,
        sellerId,
        planId: plan.id,
        monthlyPriceCents: input.monthlyPriceCents ?? contractPrice(plan, input.branchCount),
        branchCount: input.branchCount,
        conditions: input.conditions,
        notes: input.notes,
        signedAt: input.signedAt,
        createdBy: ctx.staffUserId,
      })
      .returning();
    if (["potential", "negotiating"].includes(merchant.commercialStatus)) {
      await moveCommercialStatus(tx, ctx, merchant.id, "contracted", "Contratación cargada");
    }
    await notifyAdmins(
      tx,
      { type: "contract_pending", title: `Contratación para validar: ${merchant.name}`, body: plan.name, link: `/admin/contrataciones?estado=pending_validation` },
      ctx.staffUserId,
    );
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "contract.created",
      entityType: "contract",
      entityId: contract.id,
      data: { sellerId, planId: plan.id, monthlyPriceCents: contract.monthlyPriceCents, signedAt: input.signedAt },
    });
    return contract;
  });
}

const validateInput = z.object({
  contractId: z.uuid(),
  approve: z.boolean(),
  reason: optionalText(500),
});

// Validación del admin. Aprobada: activa; si el comercio ya opera (tiene
// programa), queda activada y el comercio pasa a activo. Rechazada: el comercio
// vuelve a "en negociación" si no tiene otra contratación viva.
export async function validateContract(db: Db, ctx: StaffContext, rawInput: z.input<typeof validateInput>) {
  if (!hasPermission(ctx, "admin.contracts")) throw new DomainError("forbidden");
  const input = parse(validateInput, rawInput);
  if (!input.approve && !input.reason) throw new DomainError("invalid_input", "Indicá el motivo del rechazo");
  return db.transaction(async (tx) => {
    const [contract] = await tx.select().from(contracts).where(eq(contracts.id, input.contractId)).for("update");
    if (!contract) throw new DomainError("not_found");
    if (contract.status !== "pending_validation") throw new DomainError("invalid_input", "La contratación ya fue validada");
    const [program] = await tx.select({ id: loyaltyPrograms.id }).from(loyaltyPrograms).where(eq(loyaltyPrograms.merchantId, contract.merchantId));
    const now = new Date();
    const [updated] = await tx
      .update(contracts)
      .set(
        input.approve
          ? { status: "active", validatedBy: ctx.staffUserId, validatedAt: now, activatedAt: program ? now : null }
          : { status: "rejected", validatedBy: ctx.staffUserId, validatedAt: now, endReason: input.reason },
      )
      .where(eq(contracts.id, contract.id))
      .returning();
    if (input.approve && program) {
      await moveCommercialStatus(tx, ctx, contract.merchantId, "active", "Contratación validada");
    } else if (!input.approve) {
      const [other] = await tx
        .select({ id: contracts.id })
        .from(contracts)
        .where(and(eq(contracts.merchantId, contract.merchantId), ne(contracts.id, contract.id), ne(contracts.status, "rejected"), ne(contracts.status, "terminated")));
      if (!other) await moveCommercialStatus(tx, ctx, contract.merchantId, "negotiating", "Contratación rechazada");
    }
    await notifyStaff(tx, [contract.sellerId], {
      type: input.approve ? "contract_approved" : "contract_rejected",
      title: input.approve ? "Contratación validada" : "Contratación rechazada",
      body: input.reason,
      link: `/vendedor/comercios/${contract.merchantId}`,
    });
    await audit(tx, {
      merchantId: contract.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: input.approve ? "contract.validated" : "contract.rejected",
      entityType: "contract",
      entityId: contract.id,
      data: { reason: input.reason },
    });
    return updated;
  });
}

const terminateInput = z.object({
  contractId: z.uuid(),
  reason: z.string().trim().min(2).max(500),
});

// Baja de la contratación. Si el comercio no tiene otra activa, queda de baja
// y deja de operar (no se borra nada: clientes y puntos se conservan).
export async function terminateContract(db: Db, ctx: StaffContext, rawInput: z.input<typeof terminateInput>) {
  if (!hasPermission(ctx, "admin.contracts")) throw new DomainError("forbidden");
  const input = parse(terminateInput, rawInput);
  const terminated = await db.transaction(async (tx) => {
    const [contract] = await tx.select().from(contracts).where(eq(contracts.id, input.contractId)).for("update");
    if (!contract) throw new DomainError("not_found");
    if (contract.status !== "active") throw new DomainError("invalid_input", "Solo se dan de baja contrataciones activas");
    const [updated] = await tx
      .update(contracts)
      .set({ status: "terminated", endedAt: new Date(), endReason: input.reason })
      .where(eq(contracts.id, contract.id))
      .returning();
    const [other] = await tx
      .select({ id: contracts.id })
      .from(contracts)
      .where(and(eq(contracts.merchantId, contract.merchantId), eq(contracts.status, "active")));
    if (!other) await moveCommercialStatus(tx, ctx, contract.merchantId, "terminated", `Baja de contratación: ${input.reason}`);
    await audit(tx, {
      merchantId: contract.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "contract.terminated",
      entityType: "contract",
      entityId: contract.id,
      data: { reason: input.reason },
    });
    return updated;
  });
  // Cancela el débito automático; si algo falla no bloquea la baja.
  await afterContractTerminated(db, terminated.id);
  return terminated;
}

const updateInput = z.object({
  contractId: z.uuid(),
  planId: z.uuid(),
  monthlyPriceCents: z.number().int().min(0),
  branchCount: z.number().int().min(1).max(500),
  conditions: optionalText(2000),
  notes: optionalText(2000),
  sellerId: z.uuid(),
});

// Cambios en condiciones comerciales: quedan en auditoría con antes y después.
export async function updateContract(db: Db, ctx: StaffContext, rawInput: z.input<typeof updateInput>) {
  if (!hasPermission(ctx, "admin.contracts")) throw new DomainError("forbidden");
  const input = parse(updateInput, rawInput);
  return db.transaction(async (tx) => {
    const [contract] = await tx.select().from(contracts).where(eq(contracts.id, input.contractId)).for("update");
    if (!contract) throw new DomainError("not_found");
    const [plan] = await tx.select().from(plans).where(eq(plans.id, input.planId));
    if (!plan) throw new DomainError("not_found", "Plan no encontrado");
    if (input.sellerId !== contract.sellerId) await requireAssignableSeller(tx, input.sellerId);
    const { contractId, ...values } = input;
    const [updated] = await tx.update(contracts).set(values).where(eq(contracts.id, contractId)).returning();
    const changed = Object.fromEntries(
      Object.entries(values)
        .filter(([k, v]) => contract[k as keyof typeof contract] !== v)
        .map(([k, v]) => [k, { before: contract[k as keyof typeof contract], after: v }]),
    );
    if (Object.keys(changed).length > 0) {
      await audit(tx, {
        merchantId: contract.merchantId,
        actorType: "staff",
        actorId: ctx.staffUserId,
        action: "contract.updated",
        entityType: "contract",
        entityId: contract.id,
        data: changed,
      });
    }
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Inconvenientes
// ---------------------------------------------------------------------------

export async function reportIncident(db: Db, ctx: StaffContext, rawInput: { merchantId: string; description: string }) {
  const input = parse(z.object({ merchantId: z.uuid(), description: z.string().trim().min(5).max(2000) }), rawInput);
  return db.transaction(async (tx) => {
    const { merchant } = await requireMerchantAccess(tx, ctx, input.merchantId, "incidents.report", { allowVisitOnly: true });
    const [incident] = await tx
      .insert(merchantIncidents)
      .values({ merchantId: merchant.id, description: input.description, reportedBy: ctx.staffUserId })
      .returning();
    await notifyAdmins(
      tx,
      { type: "incident", title: `Inconveniente en ${merchant.name}`, body: input.description.slice(0, 140), link: `/admin/comercios/${merchant.id}` },
      ctx.staffUserId,
    );
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "incident.reported",
      entityType: "merchant_incident",
      entityId: incident.id,
    });
    return incident;
  });
}

export async function resolveIncident(db: Db, ctx: StaffContext, rawInput: { incidentId: string; resolution: string }) {
  const input = parse(z.object({ incidentId: z.uuid(), resolution: z.string().trim().min(2).max(2000) }), rawInput);
  return db.transaction(async (tx) => {
    const [incident] = await tx.select().from(merchantIncidents).where(eq(merchantIncidents.id, input.incidentId)).for("update");
    if (!incident) throw new DomainError("not_found");
    await requireMerchantAccess(tx, ctx, incident.merchantId, "incidents.report");
    if (incident.status === "resolved") throw new DomainError("invalid_input", "Ya estaba resuelto");
    const [updated] = await tx
      .update(merchantIncidents)
      .set({ status: "resolved", resolvedBy: ctx.staffUserId, resolvedAt: new Date(), resolution: input.resolution })
      .where(eq(merchantIncidents.id, incident.id))
      .returning();
    if (incident.reportedBy !== ctx.staffUserId) {
      await notifyStaff(tx, [incident.reportedBy], { type: "incident_resolved", title: "Inconveniente resuelto", body: input.resolution, link: `/vendedor/comercios/${incident.merchantId}` });
    }
    await audit(tx, {
      merchantId: incident.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "incident.resolved",
      entityType: "merchant_incident",
      entityId: incident.id,
      data: { resolution: input.resolution },
    });
    return updated;
  });
}
