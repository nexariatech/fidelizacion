import { startDirectDebitAction } from "@/app/actions/billing";
import { ActionForm } from "@/components/action-form";
import { BillingPaymentStatus, BillingStatus, SubscriptionStatus } from "@/components/commercial";
import { ButtonLink, Card, Empty } from "@/components/ui";
import { formatDayAr, formatMoney } from "@/lib/format";
import type { merchantBilling } from "@/server/services/commercial/billing";

type Billing = Awaited<ReturnType<typeof merchantBilling>>;

// Panel del dueño: estado del débito automático y últimos cobros.
export function DirectDebitCard({ merchantId, billing, configured, justSubscribed }: { merchantId: string; billing: Billing; configured: boolean; justSubscribed: boolean }) {
  const { subscription: sub, merchant, contract } = billing;
  const atRisk = merchant.billingStatus === "past_due" || merchant.billingStatus === "suspended";
  return (
    <Card title="Débito automático">
      <div className="space-y-4 text-sm">
        {justSubscribed && <p className="rounded-xl bg-green-50 px-3 py-2 text-green-800">Listo, estamos confirmando tu débito. En unos minutos vas a verlo activo acá.</p>}
        {!contract ? (
          <Empty>Todavía no tenés una contratación activa.</Empty>
        ) : !configured ? (
          <Empty>Mercado Pago no está configurado.</Empty>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <BillingStatus value={merchant.billingStatus} />
              {sub && <SubscriptionStatus value={sub.status} />}
              <span className="text-neutral-600">Abono mensual: {formatMoney(sub?.amountCents ?? contract.monthlyPriceCents)}</span>
            </div>
            {sub?.status === "authorized" && <p className="text-neutral-600">Próximo cobro: {formatDayAr(sub.nextPaymentDate)}</p>}
            {atRisk && (
              <p role="alert" className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">
                {merchant.billingStatus === "suspended"
                  ? "Tu comercio está suspendido por falta de pago. Actualizá tu medio de pago para volver a operar."
                  : "No pudimos cobrar tu último pago. Actualizá tu medio de pago antes de que se suspenda el servicio."}
              </p>
            )}
            {(!sub || sub.status === "cancelled") && (
              <ActionForm action={startDirectDebitAction} submitLabel="Activar débito automático">
                <input type="hidden" name="merchantId" value={merchantId} />
              </ActionForm>
            )}
            {sub && sub.status !== "authorized" && sub.status !== "cancelled" && (
              <ButtonLink href={sub.initPoint}>{sub.status === "pending" ? "Continuar con Mercado Pago" : "Actualizar medio de pago"}</ButtonLink>
            )}
            {sub && sub.status === "authorized" && atRisk && <ButtonLink href={sub.initPoint}>Actualizar medio de pago</ButtonLink>}
          </>
        )}
        {billing.payments.length > 0 && (
          <ul className="divide-y divide-neutral-100">
            {billing.payments.slice(0, 6).map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {formatDayAr(p.paidAt ?? p.createdAt)} · {formatMoney(p.amountCents)}
                </span>
                <BillingPaymentStatus value={p.status} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
