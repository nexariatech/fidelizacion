import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "../../db/client";
import { merchants, visitAttachments, visits } from "../../db/schema";
import { hasPermission, type StaffContext } from "../../auth/context";
import { DomainError } from "../../domain/errors";
import { parse } from "../../domain/validation";
import { audit } from "../audit";
import { requireAssignableSeller, requireMerchantAccess } from "./access";
import { notifyStaff } from "./notifications";

export const visitPurposes = ["prospecting", "sale", "maintenance", "advice", "support", "follow_up"] as const;
export const visitResults = ["successful", "contact_absent", "closed", "cancelled", "rescheduled", "rejected", "contracted"] as const;
// Resultados que piden una nueva fecha.
export const resultsThatReschedule = ["contact_absent", "closed", "rescheduled"] as const;

const optionalNotes = z
  .string()
  .trim()
  .max(2000)
  .nullish()
  .transform((v) => v || null);

const scheduleInput = z.object({
  merchantId: z.uuid(),
  // Solo admin.visits puede asignar a otro vendedor.
  sellerId: z.uuid().nullish(),
  purpose: z.enum(visitPurposes),
  scheduledFor: z.coerce.date(),
  plannedNotes: optionalNotes,
});

async function insertScheduled(
  tx: Tx,
  ctx: StaffContext,
  values: { merchantId: string; sellerId: string; purpose: (typeof visitPurposes)[number]; scheduledFor: Date; plannedNotes: string | null; rescheduledFromId?: string },
  merchantName: string,
) {
  const [visit] = await tx
    .insert(visits)
    .values({ ...values, status: "scheduled", createdBy: ctx.staffUserId })
    .returning();
  if (values.sellerId !== ctx.staffUserId) {
    await notifyStaff(tx, [values.sellerId], {
      type: values.rescheduledFromId ? "visit_rescheduled" : "visit_assigned",
      title: `${values.rescheduledFromId ? "Visita reprogramada" : "Nueva visita"}: ${merchantName}`,
      body: `Para el ${values.scheduledFor.toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" })}`,
      link: `/vendedor/comercios/${values.merchantId}`,
    });
  }
  return visit;
}

export async function scheduleVisit(db: Db, ctx: StaffContext, rawInput: z.input<typeof scheduleInput>) {
  const input = parse(scheduleInput, rawInput);
  return db.transaction(async (tx) => {
    const isVisitAdmin = hasPermission(ctx, "admin.visits");
    const sellerId = input.sellerId && input.sellerId !== ctx.staffUserId ? input.sellerId : ctx.staffUserId;
    if (sellerId !== ctx.staffUserId && !isVisitAdmin) throw new DomainError("forbidden");
    // El admin de visitas puede asignar en cualquier comercio; el vendedor, en su cartera.
    const { merchant } = await requireMerchantAccess(tx, ctx, input.merchantId, "visits.manage", { adminPermission: "admin.visits" });
    await requireAssignableSeller(tx, sellerId);
    const visit = await insertScheduled(
      tx,
      ctx,
      { merchantId: merchant.id, sellerId, purpose: input.purpose, scheduledFor: input.scheduledFor, plannedNotes: input.plannedNotes },
      merchant.name,
    );
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "visit.scheduled",
      entityType: "visit",
      entityId: visit.id,
      data: { sellerId, purpose: input.purpose, scheduledFor: input.scheduledFor },
    });
    return visit;
  });
}

const recordInput = z
  .object({
    // Con visitId se cierra una visita programada; sin él, se registra una visita
    // no planificada en el comercio.
    visitId: z.uuid().nullish(),
    merchantId: z.uuid(),
    purpose: z.enum(visitPurposes),
    result: z.enum(visitResults),
    doneAt: z.coerce.date().optional(),
    notes: optionalNotes,
    rescheduleFor: z.coerce.date().nullish(),
  })
  .refine((v) => v.result !== "rescheduled" || v.rescheduleFor, "Indicá la nueva fecha de la visita");

// Registra lo que pasó en la visita. Si el responsable no estaba, estaba
// cerrado o se reprogramó, puede dejar programada la próxima.
export async function recordVisit(db: Db, ctx: StaffContext, rawInput: z.input<typeof recordInput>) {
  const input = parse(recordInput, rawInput);
  return db.transaction(async (tx) => {
    const isVisitAdmin = hasPermission(ctx, "admin.visits");
    const { merchant } = await requireMerchantAccess(tx, ctx, input.merchantId, "visits.manage", {
      allowVisitOnly: true,
      adminPermission: "admin.visits",
    });
    const doneAt = input.doneAt ?? new Date();
    if (doneAt.getTime() > Date.now() + 5 * 60_000) throw new DomainError("invalid_input", "La visita no puede ser en el futuro");

    let visit;
    if (input.visitId) {
      const [scheduled] = await tx.select().from(visits).where(eq(visits.id, input.visitId)).for("update");
      if (!scheduled || scheduled.merchantId !== merchant.id) throw new DomainError("not_found", "Visita no encontrada");
      if (scheduled.status !== "scheduled") throw new DomainError("invalid_input", "Esa visita ya estaba cerrada");
      if (scheduled.sellerId !== ctx.staffUserId && !isVisitAdmin) throw new DomainError("forbidden", "La visita es de otro vendedor");
      [visit] = await tx
        .update(visits)
        .set({ status: "done", result: input.result, doneAt, notes: input.notes, purpose: input.purpose, updatedAt: new Date() })
        .where(eq(visits.id, scheduled.id))
        .returning();
    } else {
      if (ctx.platformRole === "none") throw new DomainError("forbidden");
      [visit] = await tx
        .insert(visits)
        .values({
          merchantId: merchant.id,
          sellerId: ctx.staffUserId,
          purpose: input.purpose,
          status: "done",
          result: input.result,
          doneAt,
          notes: input.notes,
          createdBy: ctx.staffUserId,
        })
        .returning();
    }
    let next = null;
    if (input.rescheduleFor) {
      if (input.rescheduleFor.getTime() <= Date.now()) throw new DomainError("invalid_input", "La nueva fecha debe ser futura");
      next = await insertScheduled(
        tx,
        ctx,
        {
          merchantId: merchant.id,
          sellerId: visit.sellerId,
          purpose: input.purpose,
          scheduledFor: input.rescheduleFor,
          plannedNotes: input.notes,
          rescheduledFromId: visit.id,
        },
        merchant.name,
      );
    }
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "visit.recorded",
      entityType: "visit",
      entityId: visit.id,
      data: { result: input.result, purpose: input.purpose, doneAt, nextVisitId: next?.id ?? null },
    });
    return { visit, next };
  });
}

async function loadVisitForChange(tx: Tx, ctx: StaffContext, visitId: string) {
  const [visit] = await tx.select().from(visits).where(eq(visits.id, visitId)).for("update");
  if (!visit) throw new DomainError("not_found", "Visita no encontrada");
  const isVisitAdmin = hasPermission(ctx, "admin.visits");
  if (!isVisitAdmin) {
    if (visit.sellerId !== ctx.staffUserId) throw new DomainError("not_found", "Visita no encontrada");
    await requireMerchantAccess(tx, ctx, visit.merchantId, "visits.manage", { allowVisitOnly: true });
  }
  return { visit, isVisitAdmin };
}

const rescheduleInput = z.object({
  visitId: z.uuid(),
  scheduledFor: z.coerce.date(),
  sellerId: z.uuid().nullish(),
  reason: z.string().trim().min(2).max(500),
});

// Cambia la fecha (y, el admin, el vendedor) de una visita pendiente. La
// original queda cancelada como "reprogramada" y enlazada con la nueva.
export async function rescheduleVisit(db: Db, ctx: StaffContext, rawInput: z.input<typeof rescheduleInput>) {
  const input = parse(rescheduleInput, rawInput);
  if (input.scheduledFor.getTime() <= Date.now()) throw new DomainError("invalid_input", "La nueva fecha debe ser futura");
  return db.transaction(async (tx) => {
    const { visit, isVisitAdmin } = await loadVisitForChange(tx, ctx, input.visitId);
    if (visit.status !== "scheduled") throw new DomainError("invalid_input", "Solo se reprograman visitas pendientes");
    const sellerId = input.sellerId ?? visit.sellerId;
    if (sellerId !== visit.sellerId && !isVisitAdmin) throw new DomainError("forbidden");
    await requireAssignableSeller(tx, sellerId);
    await tx
      .update(visits)
      .set({ status: "cancelled", result: "rescheduled", notes: input.reason, updatedAt: new Date() })
      .where(eq(visits.id, visit.id));
    const [merchant] = await tx.select({ name: merchants.name }).from(merchants).where(eq(merchants.id, visit.merchantId));
    const next = await insertScheduled(
      tx,
      ctx,
      {
        merchantId: visit.merchantId,
        sellerId,
        purpose: visit.purpose,
        scheduledFor: input.scheduledFor,
        plannedNotes: visit.plannedNotes,
        rescheduledFromId: visit.id,
      },
      merchant.name,
    );
    if (visit.sellerId !== ctx.staffUserId && visit.sellerId !== sellerId) {
      await notifyStaff(tx, [visit.sellerId], {
        type: "visit_reassigned",
        title: `Te quitaron una visita: ${merchant.name}`,
        body: input.reason,
      });
    }
    await audit(tx, {
      merchantId: visit.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "visit.rescheduled",
      entityType: "visit",
      entityId: visit.id,
      data: { from: visit.scheduledFor, to: input.scheduledFor, sellerBefore: visit.sellerId, sellerAfter: sellerId, reason: input.reason, nextVisitId: next.id },
    });
    return next;
  });
}

export async function cancelVisit(db: Db, ctx: StaffContext, rawInput: { visitId: string; reason: string }) {
  const input = parse(z.object({ visitId: z.uuid(), reason: z.string().trim().min(2).max(500) }), rawInput);
  return db.transaction(async (tx) => {
    const { visit } = await loadVisitForChange(tx, ctx, input.visitId);
    if (visit.status !== "scheduled") throw new DomainError("invalid_input", "Solo se cancelan visitas pendientes");
    const [updated] = await tx
      .update(visits)
      .set({ status: "cancelled", result: "cancelled", notes: input.reason, updatedAt: new Date() })
      .where(eq(visits.id, visit.id))
      .returning();
    if (visit.sellerId !== ctx.staffUserId) {
      await notifyStaff(tx, [visit.sellerId], { type: "visit_cancelled", title: "Visita cancelada", body: input.reason, link: `/vendedor/comercios/${visit.merchantId}` });
    }
    await audit(tx, {
      merchantId: visit.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "visit.cancelled",
      entityType: "visit",
      entityId: visit.id,
      data: { reason: input.reason },
    });
    return updated;
  });
}

const editInput = z.object({
  visitId: z.uuid(),
  result: z.enum(visitResults),
  notes: optionalNotes,
});

// Corrige el resultado o las observaciones de una visita ya registrada. Queda
// en auditoría con el valor anterior.
export async function editVisit(db: Db, ctx: StaffContext, rawInput: z.input<typeof editInput>) {
  const input = parse(editInput, rawInput);
  return db.transaction(async (tx) => {
    const { visit } = await loadVisitForChange(tx, ctx, input.visitId);
    if (visit.status !== "done") throw new DomainError("invalid_input", "Solo se corrigen visitas realizadas");
    const [updated] = await tx
      .update(visits)
      .set({ result: input.result, notes: input.notes, updatedAt: new Date() })
      .where(eq(visits.id, visit.id))
      .returning();
    await audit(tx, {
      merchantId: visit.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "visit.edited",
      entityType: "visit",
      entityId: visit.id,
      data: { before: { result: visit.result, notes: visit.notes }, after: { result: input.result, notes: input.notes } },
    });
    return updated;
  });
}

// Autoriza subir o ver adjuntos de una visita: el vendedor de la visita, quien
// tenga acceso al comercio, o el admin de visitas.
export async function requireVisitAccess(db: Db | Tx, ctx: StaffContext, visitId: string) {
  const [visit] = await db.select().from(visits).where(eq(visits.id, visitId));
  if (!visit) throw new DomainError("not_found", "Visita no encontrada");
  if (!hasPermission(ctx, "admin.visits") && visit.sellerId !== ctx.staffUserId) {
    await requireMerchantAccess(db, ctx, visit.merchantId, undefined, { allowVisitOnly: true });
  }
  return visit;
}

export async function addVisitAttachment(
  db: Db,
  ctx: StaffContext,
  input: { visitId: string; storagePath: string; fileName: string; mimeType: string; sizeBytes: number },
) {
  return db.transaction(async (tx) => {
    const visit = await requireVisitAccess(tx, ctx, input.visitId);
    const [attachment] = await tx.insert(visitAttachments).values({ ...input, uploadedBy: ctx.staffUserId }).returning();
    await audit(tx, {
      merchantId: visit.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "visit.attachment_added",
      entityType: "visit_attachment",
      entityId: attachment.id,
      data: { visitId: visit.id, fileName: input.fileName, sizeBytes: input.sizeBytes },
    });
    return attachment;
  });
}
