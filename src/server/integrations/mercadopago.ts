// Cliente mínimo de la API REST de Mercado Pago (suscripciones), sin SDK.
const BASE_URL = "https://api.mercadopago.com";

export function isMercadoPagoConfigured() {
  return Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN);
}

export class MercadoPagoError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "MercadoPagoError";
  }
}

async function request<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  const token = process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (!token) throw new MercadoPagoError("Mercado Pago no está configurado (falta MERCADOPAGO_ACCESS_TOKEN)");
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) throw new MercadoPagoError(`Mercado Pago respondió ${res.status} en ${method} ${path}: ${text.slice(0, 300)}`, res.status);
  return (text ? JSON.parse(text) : {}) as T;
}

const pesos = (cents: number) => Math.round(cents) / 100;
const recurring = (amountCents: number) => ({ transaction_amount: pesos(amountCents), currency_id: "ARS" });

export type MpPreapprovalStatus = "pending" | "authorized" | "paused" | "cancelled";

export type MpPreapproval = {
  id: string;
  planId: string | null;
  status: MpPreapprovalStatus;
  nextPaymentDate: Date | null;
};

export type MpAuthorizedPayment = {
  id: string;
  preapprovalId: string;
  amountCents: number;
  // Estado del cobro programado: scheduled | processed | recycling | cancelled.
  status: string;
  paymentId: string | null;
  // Estado del pago real asociado (approved, rejected, ...), si ya existe.
  paymentStatus: string | null;
  paidAt: Date | null;
};

export async function createPreapprovalPlan(input: { reason: string; amountCents: number; backUrl: string }) {
  const r = await request<{ id: string; init_point: string }>("POST", "/preapproval_plan", {
    reason: input.reason,
    auto_recurring: { frequency: 1, frequency_type: "months", ...recurring(input.amountCents) },
    back_url: input.backUrl,
  });
  return { id: String(r.id), initPoint: r.init_point };
}

export async function updatePreapprovalPlanAmount(planId: string, amountCents: number) {
  await request("PUT", `/preapproval_plan/${encodeURIComponent(planId)}`, { auto_recurring: recurring(amountCents) });
}

type RawPreapproval = { id: string; preapproval_plan_id?: string | null; status: MpPreapprovalStatus; next_payment_date?: string | null };

export async function getPreapproval(id: string): Promise<MpPreapproval> {
  const r = await request<RawPreapproval>("GET", `/preapproval/${encodeURIComponent(id)}`);
  return {
    id: String(r.id),
    planId: r.preapproval_plan_id ? String(r.preapproval_plan_id) : null,
    status: r.status,
    nextPaymentDate: r.next_payment_date ? new Date(r.next_payment_date) : null,
  };
}

export async function updatePreapprovalAmount(preapprovalId: string, amountCents: number) {
  await request("PUT", `/preapproval/${encodeURIComponent(preapprovalId)}`, { auto_recurring: recurring(amountCents) });
}

export async function cancelPreapproval(preapprovalId: string) {
  await request("PUT", `/preapproval/${encodeURIComponent(preapprovalId)}`, { status: "cancelled" });
}

type RawAuthorizedPayment = {
  id: number | string;
  preapproval_id: string;
  transaction_amount: number;
  status: string;
  payment?: { id?: number | string; status?: string } | null;
  debit_date?: string | null;
  last_modified?: string | null;
  date_created?: string | null;
};

export async function getAuthorizedPayment(id: string): Promise<MpAuthorizedPayment> {
  const r = await request<RawAuthorizedPayment>("GET", `/authorized_payments/${encodeURIComponent(id)}`);
  const paidAt = r.debit_date ?? r.last_modified ?? r.date_created ?? null;
  return {
    id: String(r.id),
    preapprovalId: String(r.preapproval_id),
    amountCents: Math.round(Number(r.transaction_amount) * 100),
    status: r.status,
    paymentId: r.payment?.id != null ? String(r.payment.id) : null,
    paymentStatus: r.payment?.status ?? null,
    paidAt: paidAt ? new Date(paidAt) : null,
  };
}
