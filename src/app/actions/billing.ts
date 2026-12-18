"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { toActionError, type ActionState } from "@/lib/action-result";
import { parseMoneyToCents } from "@/lib/format";
import { requestOrigin } from "@/lib/origin";
import type { StaffContext } from "@/server/auth/context";
import { requireViewer } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { MercadoPagoError } from "@/server/integrations/mercadopago";
import {
  adminEnsureSubscription,
  cancelSubscription,
  grantBillingGrace,
  ownerEnsureSubscription,
  reactivateMerchantBilling,
  registerManualPayment,
  setGraceDays,
  suspendMerchantForBilling,
  updateSubscriptionAmount,
} from "@/server/services/commercial/billing";

const str = (fd: FormData, name: string) => String(fd.get(name) ?? "").trim();

async function staffCtx(): Promise<StaffContext> {
  const viewer = await requireViewer();
  if (!viewer.staff) redirect("/inicio");
  return viewer.staff;
}

// Los fallos de la API de Mercado Pago se muestran como error de negocio.
async function guarded<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; state: ActionState }> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    if (error instanceof MercadoPagoError) {
      console.error("[billing]", error);
      return { ok: false, state: toActionError(new DomainError("invalid_input", "No pudimos comunicarnos con Mercado Pago. Probá de nuevo en unos minutos.")) };
    }
    return { ok: false, state: toActionError(error) };
  }
}

async function adminRun(fn: (ctx: StaffContext) => Promise<unknown>, message: string): Promise<ActionState> {
  const ctx = await staffCtx();
  const r = await guarded(() => fn(ctx));
  if (!r.ok) return r.state;
  revalidatePath("/admin", "layout");
  return { message };
}

// --- Dueño del comercio -----------------------------------------------------

// Crea el plan de suscripción si falta y lleva al dueño a Mercado Pago.
export async function startDirectDebitAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const ctx = await staffCtx();
  const r = await guarded(async () => ownerEnsureSubscription(getDb(), ctx, { merchantId: str(fd, "merchantId"), origin: await requestOrigin() }));
  if (!r.ok) return r.state;
  redirect(r.value.initPoint);
}

// --- Admin -------------------------------------------------------------------

export async function ensureSubscriptionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return adminRun(async (ctx) => adminEnsureSubscription(getDb(), ctx, { merchantId: str(fd, "merchantId"), origin: await requestOrigin() }), "Link de débito listo.");
}

export async function manualPaymentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return adminRun((ctx) => {
    const amountCents = parseMoneyToCents(str(fd, "amount"));
    if (amountCents === null) throw new DomainError("invalid_input", "Importe inválido");
    return registerManualPayment(getDb(), ctx, { merchantId: str(fd, "merchantId"), amountCents, paidAt: str(fd, "paidAt"), note: str(fd, "note") || null });
  }, "Pago registrado.");
}

export async function grantGraceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return adminRun((ctx) => grantBillingGrace(getDb(), ctx, { merchantId: str(fd, "merchantId"), until: str(fd, "until") }), "Días de gracia otorgados.");
}

export async function suspendBillingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return adminRun((ctx) => suspendMerchantForBilling(getDb(), ctx, { merchantId: str(fd, "merchantId"), reason: str(fd, "reason") || null }), "Comercio suspendido por falta de pago.");
}

export async function reactivateBillingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return adminRun((ctx) => reactivateMerchantBilling(getDb(), ctx, { merchantId: str(fd, "merchantId") }), "Comercio reactivado.");
}

export async function updateAmountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return adminRun((ctx) => updateSubscriptionAmount(getDb(), ctx, { merchantId: str(fd, "merchantId") }), "Monto actualizado en Mercado Pago.");
}

export async function cancelSubscriptionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return adminRun((ctx) => cancelSubscription(getDb(), ctx, { merchantId: str(fd, "merchantId") }), "Suscripción cancelada.");
}

export async function graceDaysAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return adminRun((ctx) => setGraceDays(getDb(), ctx, { graceDays: Number(str(fd, "graceDays")) }), "Días de gracia guardados.");
}
