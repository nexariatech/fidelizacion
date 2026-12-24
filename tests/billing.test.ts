import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { billingPayments, billingSubscriptions, contracts, merchants, plans, staffNotifications } from "@/server/db/schema";
import type { StaffContext } from "@/server/auth/context";

vi.mock("@/server/integrations/mercadopago", () => ({
  isMercadoPagoConfigured: vi.fn(() => true),
  createPreapprovalPlan: vi.fn(),
  updatePreapprovalPlanAmount: vi.fn(),
  getPreapproval: vi.fn(),
  updatePreapprovalAmount: vi.fn(),
  cancelPreapproval: vi.fn(),
  getAuthorizedPayment: vi.fn(),
}));

import * as mp from "@/server/integrations/mercadopago";
import {
  adminEnsureSubscription,
  billingOverview,
  grantBillingGrace,
  handleMercadoPagoEvent,
  ownerEnsureSubscription,
  reactivateMerchantBilling,
  registerManualPayment,
  runBillingCron,
  setGraceDays,
  suspendMerchantForBilling,
  updateSubscriptionAmount,
} from "@/server/services/commercial/billing";
import { terminateContract } from "@/server/services/commercial/contracts";
import { setCommercialStatus } from "@/server/services/commercial/merchants";
import { todayAr } from "@/server/services/commercial/period";
import { createMerchant, createPlatformAdmin, createPlatformUser, createSeller, setupTestDb } from "./helpers";

const m = vi.mocked(mp);

let db: Db;
let close: () => Promise<void>;
let admin: StaffContext;

beforeAll(async () => {
  ({ db, close } = await setupTestDb());
  admin = await createPlatformAdmin(db);
});
afterAll(async () => close());
beforeEach(() => vi.clearAllMocks());

let seq = 0;
async function fixture() {
  const base = await createMerchant(db);
  const seller = await createSeller(db);
  const [plan] = await db.insert(plans).values({ name: `Plan ${randomUUID()}`, monthlyPriceCents: 5_000_000 }).returning();
  const [contract] = await db
    .insert(contracts)
    .values({ merchantId: base.merchant.id, sellerId: seller.staffUserId, planId: plan.id, monthlyPriceCents: 8_300_000, branchCount: 2, status: "active", signedAt: "2026-01-10", createdBy: admin.staffUserId })
    .returning();
  const n = ++seq;
  const planId = `plan-${n}-${randomUUID()}`;
  const preapprovalId = `pre-${n}-${randomUUID()}`;
  m.createPreapprovalPlan.mockResolvedValue({ id: planId, initPoint: `https://mp.test/subscribe/${planId}` });
  m.getPreapproval.mockResolvedValue({ id: preapprovalId, planId, status: "authorized", nextPaymentDate: new Date("2026-02-10T00:00:00Z") });
  return { ...base, contract, planId, preapprovalId };
}

async function subscribe(f: Awaited<ReturnType<typeof fixture>>) {
  const sub = await adminEnsureSubscription(db, admin, { merchantId: f.merchant.id, origin: "https://app.test" });
  await handleMercadoPagoEvent(db, { topic: "subscription_preapproval", id: f.preapprovalId });
  return sub;
}

function authorizedPayment(f: Awaited<ReturnType<typeof fixture>>, id: string, paymentStatus: string | null, extra: Partial<Awaited<ReturnType<typeof mp.getAuthorizedPayment>>> = {}) {
  m.getAuthorizedPayment.mockResolvedValue({
    id,
    preapprovalId: f.preapprovalId,
    amountCents: 8_300_000,
    status: paymentStatus === "approved" ? "processed" : "scheduled",
    paymentId: "9001",
    paymentStatus,
    paidAt: new Date(),
    ...extra,
  });
}

const merchantRow = async (id: string) => (await db.select().from(merchants).where(eq(merchants.id, id)))[0];
const paymentsOf = (merchantId: string) => db.select().from(billingPayments).where(eq(billingPayments.merchantId, merchantId));

describe("suscripción", () => {
  it("crea el plan en Mercado Pago a pedido con el total del contrato y guarda id y link", async () => {
    const f = await fixture();
    const sub = await adminEnsureSubscription(db, admin, { merchantId: f.merchant.id, origin: "https://app.test" });
    expect(sub.mpPlanId).toBe(f.planId);
    expect(sub.initPoint).toBe(`https://mp.test/subscribe/${f.planId}`);
    expect(sub.amountCents).toBe(8_300_000);
    expect(m.createPreapprovalPlan).toHaveBeenCalledWith({
      reason: "1puntomas - Comercio",
      amountCents: 8_300_000,
      backUrl: `https://app.test/comercio/${f.merchant.id}?debito=ok`,
    });
    // Segunda vez: reutiliza la suscripción, no vuelve a llamar a Mercado Pago.
    const again = await ownerEnsureSubscription(db, f.owner, { merchantId: f.merchant.id, origin: "https://app.test" });
    expect(again.id).toBe(sub.id);
    expect(m.createPreapprovalPlan).toHaveBeenCalledTimes(1);
  });

  it("no crea nada sin contratación activa ni sin Mercado Pago configurado", async () => {
    const f = await fixture();
    await db.update(contracts).set({ status: "terminated" }).where(eq(contracts.id, f.contract.id));
    await expect(adminEnsureSubscription(db, admin, { merchantId: f.merchant.id, origin: "https://app.test" })).rejects.toMatchObject({ code: "invalid_input" });
    await db.update(contracts).set({ status: "active" }).where(eq(contracts.id, f.contract.id));
    m.isMercadoPagoConfigured.mockReturnValueOnce(false);
    await expect(adminEnsureSubscription(db, admin, { merchantId: f.merchant.id, origin: "https://app.test" })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("la adhesión del dueño enlaza la preaprobación por el id del plan", async () => {
    const f = await fixture();
    await subscribe(f);
    const [sub] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.merchantId, f.merchant.id));
    expect(sub).toMatchObject({ mpPreapprovalId: f.preapprovalId, status: "authorized" });
  });

  it("ignora notificaciones de otros temas y de suscripciones desconocidas", async () => {
    const f = await fixture();
    expect(await handleMercadoPagoEvent(db, { topic: "payment", id: "1" })).toBe("ignored");
    m.getPreapproval.mockResolvedValue({ id: "x", planId: "desconocido", status: "authorized", nextPaymentDate: null });
    expect(await handleMercadoPagoEvent(db, { topic: "subscription_preapproval", id: "x" })).toBe("ignored");
    expect(f.merchant.id).toBeTruthy();
  });

  it("actualizar monto lo envía a la suscripción y al plan", async () => {
    const f = await fixture();
    await subscribe(f);
    await db.update(contracts).set({ monthlyPriceCents: 9_000_000 }).where(eq(contracts.id, f.contract.id));
    await updateSubscriptionAmount(db, admin, { merchantId: f.merchant.id });
    expect(m.updatePreapprovalAmount).toHaveBeenCalledWith(f.preapprovalId, 9_000_000);
    expect(m.updatePreapprovalPlanAmount).toHaveBeenCalledWith(f.planId, 9_000_000);
    const [sub] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.merchantId, f.merchant.id));
    expect(sub.amountCents).toBe(9_000_000);
  });

  it("dar de baja la contratación cancela la suscripción y no se bloquea si Mercado Pago falla", async () => {
    const f = await fixture();
    await subscribe(f);
    m.cancelPreapproval.mockRejectedValueOnce(new Error("MP caído"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await terminateContract(db, admin, { contractId: f.contract.id, reason: "Pidió la baja" });
    expect(m.cancelPreapproval).toHaveBeenCalledWith(f.preapprovalId);
    const [sub] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.merchantId, f.merchant.id));
    expect(sub.status).toBe("cancelled");
    expect((await merchantRow(f.merchant.id)).billingStatus).toBe("none");
    vi.restoreAllMocks();
  });
});

describe("pagos por webhook", () => {
  it("un pago aprobado deja al comercio al día y reactiva uno suspendido por cobranza", async () => {
    const f = await fixture();
    await subscribe(f);
    await suspendMerchantForBilling(db, admin, { merchantId: f.merchant.id });
    expect(await merchantRow(f.merchant.id)).toMatchObject({ status: "suspended", commercialStatus: "suspended", billingStatus: "suspended" });

    authorizedPayment(f, "ap-1", "approved");
    expect(await handleMercadoPagoEvent(db, { topic: "subscription_authorized_payment", id: "ap-1" })).toBe("processed");
    expect(await merchantRow(f.merchant.id)).toMatchObject({ status: "active", commercialStatus: "active", billingStatus: "active", pastDueSince: null });
    const rows = await paymentsOf(f.merchant.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "approved", source: "mercadopago", amountCents: 8_300_000, mpPaymentId: "9001" });
  });

  it("no reactiva un comercio que el admin suspendió por otro motivo", async () => {
    const f = await fixture();
    await subscribe(f);
    await setCommercialStatus(db, admin, { merchantId: f.merchant.id, status: "suspended", reason: "Otro motivo" });
    authorizedPayment(f, "ap-2", "approved");
    await handleMercadoPagoEvent(db, { topic: "subscription_authorized_payment", id: "ap-2" });
    expect(await merchantRow(f.merchant.id)).toMatchObject({ status: "suspended", commercialStatus: "suspended", billingStatus: "active" });
  });

  it("un pago rechazado marca mora, registra desde cuándo y avisa al dueño", async () => {
    const f = await fixture();
    await subscribe(f);
    authorizedPayment(f, "ap-3", "rejected");
    await handleMercadoPagoEvent(db, { topic: "subscription_authorized_payment", id: "ap-3" });
    const row = await merchantRow(f.merchant.id);
    expect(row.billingStatus).toBe("past_due");
    expect(row.pastDueSince).toBeInstanceOf(Date);
    expect(row.status).toBe("active");
    const notes = await db.select().from(staffNotifications).where(eq(staffNotifications.recipientId, f.owner.staffUserId));
    expect(notes.map((n) => n.type)).toContain("billing_past_due");
  });

  it("es idempotente: el mismo cobro dos veces deja una sola fila y un solo aviso", async () => {
    const f = await fixture();
    await subscribe(f);
    authorizedPayment(f, "ap-4", "rejected");
    await handleMercadoPagoEvent(db, { topic: "subscription_authorized_payment", id: "ap-4" });
    await handleMercadoPagoEvent(db, { topic: "subscription_authorized_payment", id: "ap-4" });
    expect(await paymentsOf(f.merchant.id)).toHaveLength(1);
    const notes = await db.select().from(staffNotifications).where(eq(staffNotifications.recipientId, f.owner.staffUserId));
    expect(notes.filter((n) => n.type === "billing_past_due")).toHaveLength(1);
    // El reintento aprobado actualiza la misma fila y regulariza.
    authorizedPayment(f, "ap-4", "approved");
    await handleMercadoPagoEvent(db, { topic: "subscription_authorized_payment", id: "ap-4" });
    const rows = await paymentsOf(f.merchant.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("approved");
    expect((await merchantRow(f.merchant.id)).billingStatus).toBe("active");
  });

  it("una suscripción cancelada o pausada en Mercado Pago pasa a mora si la contratación sigue activa", async () => {
    const f = await fixture();
    await subscribe(f);
    m.getPreapproval.mockResolvedValue({ id: f.preapprovalId, planId: f.planId, status: "cancelled", nextPaymentDate: null });
    await handleMercadoPagoEvent(db, { topic: "subscription_preapproval", id: f.preapprovalId });
    expect((await merchantRow(f.merchant.id)).billingStatus).toBe("past_due");
  });
});

describe("proceso diario", () => {
  async function pastDue(daysAgo: number, graceUntil: string | null = null) {
    const f = await fixture();
    const since = new Date(Date.now() - daysAgo * 86_400_000);
    await db.update(merchants).set({ billingStatus: "past_due", pastDueSince: since, billingGraceUntil: graceUntil }).where(eq(merchants.id, f.merchant.id));
    return f;
  }

  it("suspende pasados los días de gracia y no antes", async () => {
    await setGraceDays(db, admin, { graceDays: 7 });
    const late = await pastDue(8);
    const early = await pastDue(3);
    const result = await runBillingCron(db);
    expect(result.suspended).toContain(late.merchant.id);
    expect(result.suspended).not.toContain(early.merchant.id);
    expect(await merchantRow(late.merchant.id)).toMatchObject({ status: "suspended", commercialStatus: "suspended", billingStatus: "suspended" });
    expect(await merchantRow(early.merchant.id)).toMatchObject({ status: "active", billingStatus: "past_due" });
    // Corrida repetida: no vuelve a suspender.
    expect((await runBillingCron(db)).suspended).not.toContain(late.merchant.id);
  });

  it("respeta la prórroga manual del admin", async () => {
    await setGraceDays(db, admin, { graceDays: 7 });
    const f = await pastDue(20);
    const tomorrow = new Date(Date.now() + 86_400_000 * 2).toISOString().slice(0, 10);
    await grantBillingGrace(db, admin, { merchantId: f.merchant.id, until: tomorrow });
    expect((await runBillingCron(db)).suspended).not.toContain(f.merchant.id);
    expect((await merchantRow(f.merchant.id)).billingStatus).toBe("past_due");
    // Vencida la prórroga, se suspende.
    const later = new Date(Date.now() + 86_400_000 * 5);
    expect((await runBillingCron(db, later)).suspended).toContain(f.merchant.id);
  });
});

describe("acciones del admin", () => {
  it("un pago manual deja al día y reactiva un comercio suspendido por cobranza", async () => {
    const f = await fixture();
    await suspendMerchantForBilling(db, admin, { merchantId: f.merchant.id, reason: "Mora" });
    await registerManualPayment(db, admin, { merchantId: f.merchant.id, amountCents: 8_300_000, paidAt: todayAr(), note: "Transferencia" });
    expect(await merchantRow(f.merchant.id)).toMatchObject({ status: "active", commercialStatus: "active", billingStatus: "active" });
    const rows = await paymentsOf(f.merchant.id);
    expect(rows[0]).toMatchObject({ source: "manual", status: "approved", note: "Transferencia", createdBy: admin.staffUserId });
  });

  it("reactivar sin cobrar solo aplica a suspensiones por cobranza", async () => {
    const f = await fixture();
    await expect(reactivateMerchantBilling(db, admin, { merchantId: f.merchant.id })).rejects.toMatchObject({ code: "invalid_input" });
    await suspendMerchantForBilling(db, admin, { merchantId: f.merchant.id });
    await reactivateMerchantBilling(db, admin, { merchantId: f.merchant.id });
    expect(await merchantRow(f.merchant.id)).toMatchObject({ status: "active", billingStatus: "active" });
  });

  it("quien no tiene el permiso de cobranzas es rechazado", async () => {
    const f = await fixture();
    const seller = await createSeller(db);
    const noBilling = await createPlatformUser(db, "admin", ["admin.merchants"]);
    for (const ctx of [seller, noBilling, f.owner]) {
      await expect(registerManualPayment(db, ctx, { merchantId: f.merchant.id, amountCents: 100, paidAt: "2026-01-01" })).rejects.toMatchObject({ code: "forbidden" });
      await expect(suspendMerchantForBilling(db, ctx, { merchantId: f.merchant.id })).rejects.toMatchObject({ code: "forbidden" });
      await expect(billingOverview(db, ctx)).rejects.toMatchObject({ code: "forbidden" });
      await expect(adminEnsureSubscription(db, ctx, { merchantId: f.merchant.id, origin: "https://app.test" })).rejects.toMatchObject({ code: "forbidden" });
    }
  });

  it("el dueño solo gestiona el débito de su propio comercio", async () => {
    const a = await fixture();
    const b = await fixture();
    await expect(ownerEnsureSubscription(db, a.owner, { merchantId: b.merchant.id, origin: "https://app.test" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("el resumen cuenta cobrado, mora, suspendidos y sin débito", async () => {
    const f = await fixture();
    await subscribe(f);
    authorizedPayment(f, "ap-sum", "approved");
    await handleMercadoPagoEvent(db, { topic: "subscription_authorized_payment", id: "ap-sum" });
    const { summary, rows } = await billingOverview(db, admin);
    expect(summary.collectedCents).toBeGreaterThanOrEqual(8_300_000);
    const mine = rows.find((r) => r.merchantId === f.merchant.id)!;
    expect(mine).toMatchObject({ billingStatus: "active", subscriptionStatus: "authorized", monthlyPriceCents: 8_300_000 });
    const filtered = await billingOverview(db, admin, { status: "sin_debito" });
    expect(filtered.rows.some((r) => r.merchantId === f.merchant.id)).toBe(false);
  });
});
