import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db, DbOrTx, Tx } from "../../db/client";
import { billingPayments, billingSettings, billingSubscriptions, contracts, merchants, staffAssignments } from "../../db/schema";
import { requireOwner, requirePermission, type StaffContext } from "../../auth/context";
import { DomainError } from "../../domain/errors";
import { parse } from "../../domain/validation";
import * as mp from "../../integrations/mercadopago";
import type { MpAuthorizedPayment, MpPreapproval } from "../../integrations/mercadopago";
import { audit } from "../audit";
import { notifyAdmins, notifyStaff } from "./notifications";
import { addDays, startOfDayAr, todayAr } from "./period";

// Cobranzas: débito automático con Mercado Pago (una suscripción por
// contratación) y su efecto sobre el comercio. La suspensión por falta de pago
// se marca en merchants.billing_status = 'suspended': solo esos comercios se
// reactivan solos al cobrar; uno suspendido por el admin por otro motivo no.

type Actor = { type: "staff"; id: string } | { type: "system" };
const actorFields = (a: Actor) => ({ actorType: a.type, actorId: a.type === "staff" ? a.id : null });
const staffActor = (ctx: StaffContext): Actor => ({ type: "staff", id: ctx.staffUserId });
const SYSTEM: Actor = { type: "system" };
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------

export async function getGraceDays(db: DbOrTx) {
  await db.insert(billingSettings).values({ id: true }).onConflictDoNothing();
  const [row] = await db.select({ graceDays: billingSettings.graceDays }).from(billingSettings);
  return row?.graceDays ?? 7;
}

export async function setGraceDays(db: Db, ctx: StaffContext, rawInput: { graceDays: number }) {
  requirePermission(ctx, "admin.billing");
  const { graceDays } = parse(z.object({ graceDays: z.number().int().min(0).max(90) }), rawInput);
  return db.transaction(async (tx) => {
    const before = await getGraceDays(tx);
    await tx.update(billingSettings).set({ graceDays });
    await audit(tx, {
      merchantId: null,
      ...actorFields(staffActor(ctx)),
      action: "billing.settings_changed",
      entityType: "billing_settings",
      entityId: null,
      data: { before: { graceDays: before }, after: { graceDays } },
    });
    return graceDays;
  });
}

// ---------------------------------------------------------------------------
// Efectos sobre el comercio
// ---------------------------------------------------------------------------

async function ownerIds(db: DbOrTx, merchantId: string) {
  const rows = await db
    .select({ id: staffAssignments.staffUserId })
    .from(staffAssignments)
    .where(and(eq(staffAssignments.merchantId, merchantId), eq(staffAssignments.role, "owner")));
  return rows.map((r) => r.id);
}

// Pago aprobado (Mercado Pago o manual): el comercio queda al día y, si estaba
// suspendido POR COBRANZA, vuelve a operar.
async function applyApprovedPayment(tx: Tx, merchantId: string, actor: Actor, via: string) {
  const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, merchantId)).for("update");
  if (!merchant) return;
  const wasBillingSuspended = merchant.billingStatus === "suspended";
  const reactivate = wasBillingSuspended && merchant.commercialStatus === "suspended";
  if (merchant.billingStatus === "active" && !merchant.pastDueSince && !merchant.billingGraceUntil) return;
  await tx
    .update(merchants)
    .set({
      billingStatus: "active",
      pastDueSince: null,
      billingGraceUntil: null,
      ...(reactivate ? { status: "active" as const, commercialStatus: "active" as const } : {}),
    })
    .where(eq(merchants.id, merchantId));
  await audit(tx, {
    merchantId,
    ...actorFields(actor),
    action: "billing.payment_regularized",
    entityType: "merchant",
    entityId: merchantId,
    data: { via, before: merchant.billingStatus, reactivated: reactivate },
  });
  if (wasBillingSuspended) {
    await notifyStaff(tx, await ownerIds(tx, merchantId), {
      type: "billing_regularized",
      title: "Pago recibido: tu comercio volvió a operar",
      link: `/comercio/${merchantId}`,
    });
  }
}

// Pago rechazado o débito caído: arranca (o sigue) el período de gracia.
async function markPastDue(tx: Tx, merchantId: string, actor: Actor, reason: string) {
  const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, merchantId)).for("update");
  if (!merchant || merchant.billingStatus === "suspended") return false;
  if (merchant.billingStatus === "past_due") {
    if (!merchant.pastDueSince) await tx.update(merchants).set({ pastDueSince: new Date() }).where(eq(merchants.id, merchantId));
    return false;
  }
  await tx.update(merchants).set({ billingStatus: "past_due", pastDueSince: new Date() }).where(eq(merchants.id, merchantId));
  await audit(tx, { merchantId, ...actorFields(actor), action: "billing.past_due", entityType: "merchant", entityId: merchantId, data: { reason } });
  await notifyStaff(tx, await ownerIds(tx, merchantId), {
    type: "billing_past_due",
    title: "No pudimos cobrar tu débito automático",
    body: "Actualizá tu medio de pago para evitar la suspensión del servicio.",
    link: `/comercio/${merchantId}`,
  });
  await notifyAdmins(tx, { type: "billing_past_due", title: `Cobro rechazado: ${merchant.name}`, body: reason, link: `/admin/comercios/${merchantId}` });
  return true;
}

// Suspensión por falta de pago. Solo toca el estado operativo de un comercio
// activo; el marcador billing_status = 'suspended' es lo que permite reactivarlo
// automáticamente más tarde.
async function suspendForBilling(tx: Tx, merchantId: string, actor: Actor, reason: string) {
  const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, merchantId)).for("update");
  if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");
  if (merchant.billingStatus === "suspended") return false;
  const operational = merchant.commercialStatus === "active";
  await tx
    .update(merchants)
    .set({ billingStatus: "suspended", ...(operational ? { status: "suspended" as const, commercialStatus: "suspended" as const } : {}) })
    .where(eq(merchants.id, merchantId));
  await audit(tx, {
    merchantId,
    ...actorFields(actor),
    action: "billing.suspended",
    entityType: "merchant",
    entityId: merchantId,
    data: { reason, before: merchant.billingStatus, commercialBefore: merchant.commercialStatus },
  });
  await notifyStaff(tx, await ownerIds(tx, merchantId), {
    type: "billing_suspended",
    title: "Tu comercio fue suspendido por falta de pago",
    body: "Regularizá el pago para volver a operar.",
    link: `/comercio/${merchantId}`,
  });
  await notifyAdmins(tx, { type: "billing_suspended", title: `Suspendido por falta de pago: ${merchant.name}`, body: reason, link: `/admin/comercios/${merchantId}` });
  return true;
}

// ---------------------------------------------------------------------------
// Suscripciones
// ---------------------------------------------------------------------------

export async function activeContractOf(db: DbOrTx, merchantId: string) {
  const [contract] = await db
    .select()
    .from(contracts)
    .where(and(eq(contracts.merchantId, merchantId), eq(contracts.status, "active")))
    .orderBy(desc(contracts.signedAt), desc(contracts.createdAt))
    .limit(1);
  return contract;
}

// La suscripción vigente del comercio: la de su contratación activa o, si no
// hay, la más reciente.
export async function currentSubscription(db: DbOrTx, merchantId: string) {
  const contract = await activeContractOf(db, merchantId);
  if (contract) {
    const [sub] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.contractId, contract.id));
    if (sub) return sub;
  }
  const [last] = await db
    .select()
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.merchantId, merchantId))
    .orderBy(desc(billingSubscriptions.createdAt))
    .limit(1);
  return last;
}

// Crea el plan de suscripción en Mercado Pago si todavía no existe para la
// contratación activa del comercio. La llamada a MP va fuera de transacción.
async function ensureSubscription(db: Db, merchantId: string, origin: string, actor: Actor) {
  if (!mp.isMercadoPagoConfigured()) throw new DomainError("invalid_input", "Mercado Pago no está configurado.");
  const contract = await activeContractOf(db, merchantId);
  if (!contract) throw new DomainError("invalid_input", "El comercio no tiene una contratación activa.");
  const [existing] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.contractId, contract.id));
  if (existing) return existing;
  if (contract.monthlyPriceCents <= 0) throw new DomainError("invalid_input", "La contratación no tiene un monto mensual para cobrar.");
  const [merchant] = await db.select({ name: merchants.name }).from(merchants).where(eq(merchants.id, merchantId));
  if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");

  const plan = await mp.createPreapprovalPlan({
    reason: `1puntomas - ${merchant.name}`,
    amountCents: contract.monthlyPriceCents,
    backUrl: `${origin}/comercio/${merchantId}?debito=ok`,
  });
  const [created] = await db
    .insert(billingSubscriptions)
    .values({ merchantId, contractId: contract.id, mpPlanId: plan.id, initPoint: plan.initPoint, amountCents: contract.monthlyPriceCents })
    .onConflictDoNothing()
    .returning();
  if (!created) {
    const [again] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.contractId, contract.id));
    return again;
  }
  await audit(db, {
    merchantId,
    ...actorFields(actor),
    action: "billing.subscription_created",
    entityType: "billing_subscription",
    entityId: created.id,
    data: { mpPlanId: plan.id, amountCents: created.amountCents, contractId: contract.id },
  });
  return created;
}

export async function adminEnsureSubscription(db: Db, ctx: StaffContext, input: { merchantId: string; origin: string }) {
  requirePermission(ctx, "admin.billing");
  return ensureSubscription(db, parse(z.uuid(), input.merchantId), input.origin, staffActor(ctx));
}

export async function ownerEnsureSubscription(db: Db, ctx: StaffContext, input: { merchantId: string; origin: string }) {
  requireOwner(ctx, input.merchantId);
  return ensureSubscription(db, input.merchantId, input.origin, staffActor(ctx));
}

// Actualiza el monto en Mercado Pago (suscripción vigente y plan para nuevos
// suscriptores) con el total mensual de la contratación.
export async function updateSubscriptionAmount(db: Db, ctx: StaffContext, input: { merchantId: string }) {
  requirePermission(ctx, "admin.billing");
  const merchantId = parse(z.uuid(), input.merchantId);
  const contract = await activeContractOf(db, merchantId);
  if (!contract) throw new DomainError("invalid_input", "El comercio no tiene una contratación activa.");
  const [sub] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.contractId, contract.id));
  if (!sub) throw new DomainError("invalid_input", "El comercio todavía no tiene débito automático.");
  if (contract.monthlyPriceCents <= 0) throw new DomainError("invalid_input", "La contratación no tiene un monto mensual para cobrar.");
  if (sub.mpPreapprovalId && sub.status !== "cancelled") await mp.updatePreapprovalAmount(sub.mpPreapprovalId, contract.monthlyPriceCents);
  await mp.updatePreapprovalPlanAmount(sub.mpPlanId, contract.monthlyPriceCents);
  await db.update(billingSubscriptions).set({ amountCents: contract.monthlyPriceCents, updatedAt: new Date() }).where(eq(billingSubscriptions.id, sub.id));
  await audit(db, {
    merchantId,
    ...actorFields(staffActor(ctx)),
    action: "billing.amount_updated",
    entityType: "billing_subscription",
    entityId: sub.id,
    data: { before: sub.amountCents, after: contract.monthlyPriceCents },
  });
  return contract.monthlyPriceCents;
}

export async function cancelSubscription(db: Db, ctx: StaffContext, input: { merchantId: string }) {
  requirePermission(ctx, "admin.billing");
  const merchantId = parse(z.uuid(), input.merchantId);
  const sub = await currentSubscription(db, merchantId);
  if (!sub || sub.status === "cancelled") throw new DomainError("invalid_input", "No hay una suscripción para cancelar.");
  if (sub.mpPreapprovalId) await mp.cancelPreapproval(sub.mpPreapprovalId);
  await db.update(billingSubscriptions).set({ status: "cancelled", updatedAt: new Date() }).where(eq(billingSubscriptions.id, sub.id));
  await audit(db, { merchantId, ...actorFields(staffActor(ctx)), action: "billing.subscription_cancelled", entityType: "billing_subscription", entityId: sub.id });
}

// Tras dar de baja una contratación: cancela su suscripción (si falla, se
// registra y sigue) y deja la cobranza del comercio en "sin débito" si ya no
// tiene otra contratación activa. Nunca bloquea la baja.
export async function afterContractTerminated(db: Db, contractId: string) {
  try {
    const [sub] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.contractId, contractId));
    if (sub && sub.status !== "cancelled") {
      if (sub.mpPreapprovalId && mp.isMercadoPagoConfigured()) {
        try {
          await mp.cancelPreapproval(sub.mpPreapprovalId);
        } catch (error) {
          console.error("[billing] no se pudo cancelar la suscripción en Mercado Pago", sub.id, error);
        }
      }
      await db.update(billingSubscriptions).set({ status: "cancelled", updatedAt: new Date() }).where(eq(billingSubscriptions.id, sub.id));
    }
    const [contract] = await db.select({ merchantId: contracts.merchantId }).from(contracts).where(eq(contracts.id, contractId));
    if (!contract) return;
    const other = await activeContractOf(db, contract.merchantId);
    if (!other) {
      await db
        .update(merchants)
        .set({ billingStatus: "none", pastDueSince: null, billingGraceUntil: null })
        .where(and(eq(merchants.id, contract.merchantId), ne(merchants.billingStatus, "suspended")));
    }
  } catch (error) {
    console.error("[billing] error al limpiar la cobranza de la contratación", contractId, error);
  }
}

// ---------------------------------------------------------------------------
// Webhooks de Mercado Pago (siempre se vuelve a consultar la API)
// ---------------------------------------------------------------------------

async function findSubscription(db: DbOrTx, preapproval: Pick<MpPreapproval, "id" | "planId">) {
  const [byId] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.mpPreapprovalId, preapproval.id));
  if (byId) return byId;
  if (!preapproval.planId) return undefined;
  const [byPlan] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.mpPlanId, preapproval.planId));
  return byPlan;
}

async function syncPreapproval(db: Db, pre: MpPreapproval) {
  const sub = await findSubscription(db, pre);
  if (!sub) return null;
  // Con una adhesión ya autorizada, otra que no lo está no la reemplaza.
  const replace = sub.mpPreapprovalId === pre.id || !sub.mpPreapprovalId || sub.status !== "authorized" || pre.status === "authorized";
  if (!replace) return sub;
  const [updated] = await db
    .update(billingSubscriptions)
    .set({ mpPreapprovalId: pre.id, status: pre.status, nextPaymentDate: pre.nextPaymentDate, updatedAt: new Date() })
    .where(eq(billingSubscriptions.id, sub.id))
    .returning();
  if (pre.status === "cancelled" || pre.status === "paused") {
    const [contract] = await db.select({ status: contracts.status }).from(contracts).where(eq(contracts.id, sub.contractId));
    if (contract?.status === "active") {
      await db.transaction((tx) => markPastDue(tx, sub.merchantId, SYSTEM, `Débito automático ${pre.status === "paused" ? "pausado" : "cancelado"} en Mercado Pago`));
    }
  }
  return updated;
}

type PaymentStatus = "approved" | "rejected" | "pending" | "refunded" | "cancelled";

export function mapAuthorizedPaymentStatus(p: Pick<MpAuthorizedPayment, "status" | "paymentStatus">): PaymentStatus {
  switch (p.paymentStatus) {
    case "approved":
      return "approved";
    case "rejected":
      return "rejected";
    case "refunded":
    case "charged_back":
      return "refunded";
    case "cancelled":
      return "cancelled";
  }
  if (p.status === "cancelled") return "cancelled";
  // recycling: el cobro falló y Mercado Pago lo va a reintentar.
  if (p.status === "recycling") return "rejected";
  return "pending";
}

async function processAuthorizedPayment(db: Db, pay: MpAuthorizedPayment) {
  let sub: typeof billingSubscriptions.$inferSelect | null | undefined = (
    await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.mpPreapprovalId, pay.preapprovalId))
  )[0];
  if (!sub) sub = await syncPreapproval(db, await mp.getPreapproval(pay.preapprovalId));
  if (!sub) return "ignored" as const;
  const subscription = sub;
  const status = mapAuthorizedPaymentStatus(pay);
  const paidAt = status === "approved" ? (pay.paidAt ?? new Date()) : null;
  const values = {
    merchantId: subscription.merchantId,
    subscriptionId: subscription.id,
    mpAuthorizedPaymentId: pay.id,
    mpPaymentId: pay.paymentId,
    amountCents: pay.amountCents,
    status,
    source: "mercadopago" as const,
    paidAt,
  };
  await db.transaction(async (tx) => {
    const [inserted] = await tx.insert(billingPayments).values(values).onConflictDoNothing().returning({ id: billingPayments.id });
    let previous: PaymentStatus | null = null;
    if (!inserted) {
      const [existing] = await tx.select().from(billingPayments).where(eq(billingPayments.mpAuthorizedPaymentId, pay.id)).for("update");
      previous = existing.status;
      await tx
        .update(billingPayments)
        .set({ mpPaymentId: values.mpPaymentId, amountCents: values.amountCents, status, paidAt: paidAt ?? existing.paidAt })
        .where(eq(billingPayments.id, existing.id));
    }
    if (previous === status) return;
    if (status === "approved") await applyApprovedPayment(tx, subscription.merchantId, SYSTEM, "mercadopago");
    else if (status === "rejected") await markPastDue(tx, subscription.merchantId, SYSTEM, "Pago rechazado por Mercado Pago");
  });
  return "processed" as const;
}

export type WebhookEvent = { topic: string; id: string };

// Procesa una notificación ya validada. Cualquier otro tema se ignora.
export async function handleMercadoPagoEvent(db: Db, event: WebhookEvent): Promise<"processed" | "ignored"> {
  const topic = event.topic.toLowerCase();
  if (topic === "subscription_preapproval" || topic === "preapproval") {
    const pre = await mp.getPreapproval(event.id);
    return (await syncPreapproval(db, pre)) ? "processed" : "ignored";
  }
  if (topic === "subscription_authorized_payment" || topic === "authorized_payment") {
    return processAuthorizedPayment(db, await mp.getAuthorizedPayment(event.id));
  }
  return "ignored";
}

// ---------------------------------------------------------------------------
// Acciones del admin
// ---------------------------------------------------------------------------

const manualPaymentInput = z.object({
  merchantId: z.uuid(),
  amountCents: z.number().int().positive(),
  paidAt: z.iso.date(),
  note: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((v) => v || null),
});

// Pago registrado a mano (transferencia, efectivo): mismo efecto que uno aprobado.
export async function registerManualPayment(db: Db, ctx: StaffContext, rawInput: z.input<typeof manualPaymentInput>) {
  requirePermission(ctx, "admin.billing");
  const input = parse(manualPaymentInput, rawInput);
  if (input.paidAt > todayAr()) throw new DomainError("invalid_input", "La fecha del pago no puede ser futura.");
  return db.transaction(async (tx) => {
    const [merchant] = await tx.select({ id: merchants.id }).from(merchants).where(eq(merchants.id, input.merchantId));
    if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");
    const sub = await currentSubscription(tx, input.merchantId);
    const [payment] = await tx
      .insert(billingPayments)
      .values({
        merchantId: input.merchantId,
        subscriptionId: sub?.id ?? null,
        amountCents: input.amountCents,
        status: "approved",
        source: "manual",
        paidAt: new Date(`${input.paidAt}T12:00:00-03:00`),
        note: input.note,
        createdBy: ctx.staffUserId,
      })
      .returning();
    await audit(tx, {
      merchantId: input.merchantId,
      ...actorFields(staffActor(ctx)),
      action: "billing.manual_payment",
      entityType: "billing_payment",
      entityId: payment.id,
      data: { amountCents: input.amountCents, paidAt: input.paidAt, note: input.note },
    });
    await applyApprovedPayment(tx, input.merchantId, staffActor(ctx), "manual");
    return payment;
  });
}

// Prórroga: el comercio en mora no se suspende hasta esa fecha (inclusive).
export async function grantBillingGrace(db: Db, ctx: StaffContext, rawInput: { merchantId: string; until: string }) {
  requirePermission(ctx, "admin.billing");
  const input = parse(z.object({ merchantId: z.uuid(), until: z.iso.date() }), rawInput);
  if (input.until < todayAr()) throw new DomainError("invalid_input", "La fecha de gracia no puede ser pasada.");
  return db.transaction(async (tx) => {
    const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, input.merchantId)).for("update");
    if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");
    await tx.update(merchants).set({ billingGraceUntil: input.until }).where(eq(merchants.id, merchant.id));
    await audit(tx, {
      merchantId: merchant.id,
      ...actorFields(staffActor(ctx)),
      action: "billing.grace_granted",
      entityType: "merchant",
      entityId: merchant.id,
      data: { before: merchant.billingGraceUntil, after: input.until },
    });
  });
}

export async function suspendMerchantForBilling(db: Db, ctx: StaffContext, rawInput: { merchantId: string; reason?: string | null }) {
  requirePermission(ctx, "admin.billing");
  const input = parse(z.object({ merchantId: z.uuid(), reason: z.string().trim().max(500).nullish() }), rawInput);
  return db.transaction((tx) => suspendForBilling(tx, input.merchantId, staffActor(ctx), input.reason || "Suspensión manual por falta de pago"));
}

// Reactiva sin cobrar: el comercio vuelve a operar y queda al día. Solo sobre
// suspensiones por cobranza.
export async function reactivateMerchantBilling(db: Db, ctx: StaffContext, rawInput: { merchantId: string }) {
  requirePermission(ctx, "admin.billing");
  const merchantId = parse(z.uuid(), rawInput.merchantId);
  return db.transaction(async (tx) => {
    const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, merchantId)).for("update");
    if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");
    if (merchant.billingStatus !== "suspended") throw new DomainError("invalid_input", "El comercio no está suspendido por falta de pago.");
    const reactivate = merchant.commercialStatus === "suspended";
    await tx
      .update(merchants)
      .set({ billingStatus: "active", pastDueSince: null, billingGraceUntil: null, ...(reactivate ? { status: "active" as const, commercialStatus: "active" as const } : {}) })
      .where(eq(merchants.id, merchantId));
    await audit(tx, {
      merchantId,
      ...actorFields(staffActor(ctx)),
      action: "billing.reactivated",
      entityType: "merchant",
      entityId: merchantId,
      data: { reactivated: reactivate },
    });
  });
}

// ---------------------------------------------------------------------------
// Proceso diario
// ---------------------------------------------------------------------------

// Suspende los comercios en mora cuyo plazo venció: pasados los días de gracia
// desde la mora, y también la prórroga manual si la hay (rige la más tardía).
export async function runBillingCron(db: Db, now = new Date()) {
  const graceDays = await getGraceDays(db);
  const late = await db.select().from(merchants).where(eq(merchants.billingStatus, "past_due"));
  const suspended: string[] = [];
  for (const m of late) {
    if (!m.pastDueSince) {
      await db.update(merchants).set({ pastDueSince: now }).where(eq(merchants.id, m.id));
      continue;
    }
    const byGrace = m.pastDueSince.getTime() + graceDays * DAY_MS;
    const byExtension = m.billingGraceUntil ? startOfDayAr(addDays(m.billingGraceUntil, 1)).getTime() : 0;
    if (now.getTime() <= Math.max(byGrace, byExtension)) continue;
    const done = await db.transaction((tx) => suspendForBilling(tx, m.id, SYSTEM, `Mora superior a ${graceDays} días`));
    if (done) suspended.push(m.id);
  }
  return { checked: late.length, suspended };
}

// ---------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------

export async function merchantBilling(db: DbOrTx, merchantId: string) {
  const [merchant] = await db
    .select({
      id: merchants.id,
      name: merchants.name,
      billingStatus: merchants.billingStatus,
      pastDueSince: merchants.pastDueSince,
      billingGraceUntil: merchants.billingGraceUntil,
    })
    .from(merchants)
    .where(eq(merchants.id, merchantId));
  if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");
  const [contract, subscription, payments, graceDays] = await Promise.all([
    activeContractOf(db, merchantId),
    currentSubscription(db, merchantId),
    db.select().from(billingPayments).where(eq(billingPayments.merchantId, merchantId)).orderBy(desc(billingPayments.createdAt)).limit(24),
    getGraceDays(db),
  ]);
  return { merchant, contract, subscription, payments, graceDays };
}

export async function ownerBilling(db: DbOrTx, ctx: StaffContext, merchantId: string) {
  requireOwner(ctx, merchantId);
  return merchantBilling(db, merchantId);
}

export type BillingFilters = { status?: string; zoneId?: string; sellerId?: string };

export async function billingOverview(db: DbOrTx, ctx: StaffContext, filters: BillingFilters = {}, now = new Date()) {
  requirePermission(ctx, "admin.billing");
  const rows = await listBillingRows(db, now);
  const monthStart = startOfDayAr(`${todayAr(now).slice(0, 8)}01`);
  const [collected] = await db
    .select({ total: sql<number>`coalesce(sum(${billingPayments.amountCents}), 0)::int` })
    .from(billingPayments)
    .where(and(eq(billingPayments.status, "approved"), sql`coalesce(${billingPayments.paidAt}, ${billingPayments.createdAt}) >= ${monthStart.toISOString()}::timestamptz`));
  const pastDue = rows.filter((r) => r.billingStatus === "past_due");
  const summary = {
    collectedCents: collected?.total ?? 0,
    pastDueCount: pastDue.length,
    pastDueCents: pastDue.reduce((acc, r) => acc + r.monthlyPriceCents, 0),
    suspendedCount: rows.filter((r) => r.billingStatus === "suspended").length,
    withoutDebitCount: rows.filter((r) => r.subscriptionStatus !== "authorized").length,
  };
  const filtered = rows.filter((r) => {
    if (filters.status === "sin_debito") {
      if (r.subscriptionStatus === "authorized") return false;
    } else if (filters.status && r.billingStatus !== filters.status) return false;
    if (filters.zoneId && r.zoneId !== filters.zoneId) return false;
    if (filters.sellerId && r.sellerId !== filters.sellerId) return false;
    return true;
  });
  return { summary, rows: filtered, graceDays: await getGraceDays(db) };
}

async function listBillingRows(db: DbOrTx, now: Date) {
  const rows = await db
    .select({
      merchantId: merchants.id,
      merchantName: merchants.name,
      billingStatus: merchants.billingStatus,
      pastDueSince: merchants.pastDueSince,
      billingGraceUntil: merchants.billingGraceUntil,
      zoneId: merchants.zoneId,
      contractId: contracts.id,
      monthlyPriceCents: contracts.monthlyPriceCents,
      planName: sql<string>`(select p.name from plans p where p.id = ${contracts.planId})`,
      zoneName: sql<string | null>`(select z.name from zones z where z.id = ${merchants.zoneId})`,
      sellerId: sql<string | null>`(select sa.seller_id from seller_assignments sa where sa.merchant_id = ${merchants.id} and sa.kind = 'titular' and sa.revoked_at is null limit 1)`,
      sellerName: sql<string | null>`(select u.full_name from seller_assignments sa join staff_users u on u.id = sa.seller_id where sa.merchant_id = ${merchants.id} and sa.kind = 'titular' and sa.revoked_at is null limit 1)`,
      subscriptionStatus: sql<string | null>`(select s.status::text from billing_subscriptions s where s.contract_id = ${contracts.id})`,
      lastPaymentAt: sql<Date | null>`(select max(coalesce(p.paid_at, p.created_at)) from billing_payments p where p.merchant_id = ${merchants.id} and p.status = 'approved')`,
    })
    .from(contracts)
    .innerJoin(merchants, eq(merchants.id, contracts.merchantId))
    .where(eq(contracts.status, "active"))
    .orderBy(merchants.name)
    .limit(2000);
  return rows.map((r) => ({
    ...r,
    daysPastDue:
      r.pastDueSince && (r.billingStatus === "past_due" || r.billingStatus === "suspended")
        ? Math.max(0, Math.floor((now.getTime() - r.pastDueSince.getTime()) / DAY_MS))
        : null,
  }));
}
