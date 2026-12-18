import {
  cancelSubscriptionAction,
  ensureSubscriptionAction,
  grantGraceAction,
  manualPaymentAction,
  reactivateBillingAction,
  suspendBillingAction,
  updateAmountAction,
} from "@/app/actions/billing";
import { ActionForm } from "@/components/action-form";
import { BillingPaymentStatus, BillingStatus, Details, SubscriptionStatus, Table, Td } from "@/components/commercial";
import { CopyButton } from "@/components/copy-button";
import { Card, Field, Input } from "@/components/ui";
import { formatDayAr, formatMoney, moneyInputProps } from "@/lib/format";
import type { merchantBilling } from "@/server/services/commercial/billing";
import { todayAr } from "@/server/services/commercial/period";

type Billing = Awaited<ReturnType<typeof merchantBilling>>;

export function AdminBillingCard({ merchantId, billing, configured }: { merchantId: string; billing: Billing; configured: boolean }) {
  const { merchant, contract, subscription: sub } = billing;
  const hidden = <input type="hidden" name="merchantId" value={merchantId} />;
  const today = todayAr();
  const amountOutdated = Boolean(contract && sub && sub.amountCents !== contract.monthlyPriceCents);
  return (
    <Card title="Facturación">
      <div className="space-y-4 text-sm">
        {!configured && <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">Mercado Pago no está configurado (falta MERCADOPAGO_ACCESS_TOKEN): se puede registrar pagos manuales, pero no generar débitos.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <BillingStatus value={merchant.billingStatus} />
          {sub ? <SubscriptionStatus value={sub.status} /> : <span className="text-neutral-500">Sin suscripción</span>}
          {contract && <span className="text-neutral-600">Contrato: {formatMoney(contract.monthlyPriceCents)}/mes</span>}
          {sub && <span className="text-neutral-600">· Débito: {formatMoney(sub.amountCents)}</span>}
          {sub?.status === "authorized" && <span className="text-neutral-600">· Próximo cobro {formatDayAr(sub.nextPaymentDate)}</span>}
        </div>
        {(merchant.pastDueSince || merchant.billingGraceUntil) && (
          <p className="text-neutral-600">
            {merchant.pastDueSince ? `En mora desde ${formatDayAr(merchant.pastDueSince)}. ` : ""}
            {merchant.billingGraceUntil ? `Prórroga hasta ${formatDayAr(merchant.billingGraceUntil)}. ` : ""}
            Se suspende pasados {billing.graceDays} días de mora.
          </p>
        )}
        {amountOutdated && <p className="text-amber-800">El monto del débito difiere del contrato: usá &ldquo;Actualizar monto&rdquo;.</p>}

        {sub && (
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-neutral-100 p-2 text-xs">{sub.initPoint}</code>
            <CopyButton text={sub.initPoint} />
          </div>
        )}

        <Table head={["Fecha", "Monto", "Estado", "Origen", "Nota"]} empty="Todavía no hay pagos.">
          {billing.payments.map((p) => (
            <tr key={p.id}>
              <Td>{formatDayAr(p.paidAt ?? p.createdAt)}</Td>
              <Td className="tabular-nums">{formatMoney(p.amountCents)}</Td>
              <Td>
                <BillingPaymentStatus value={p.status} />
              </Td>
              <Td>{p.source === "manual" ? "Manual" : "Mercado Pago"}</Td>
              <Td>{p.note ?? ""}</Td>
            </tr>
          ))}
        </Table>

        <div className="grid gap-3 md:grid-cols-2">
          {contract && configured && (!sub || sub.status === "cancelled") && (
            <Details summary={sub ? "Ver link de débito" : "Generar link de débito"}>
              <ActionForm action={ensureSubscriptionAction} submitLabel="Generar link">
                {hidden}
                <p className="text-xs text-neutral-500">Crea el plan de suscripción en Mercado Pago; después se puede copiar el link y enviárselo al dueño.</p>
              </ActionForm>
            </Details>
          )}
          <Details summary="Registrar pago manual">
            <ActionForm action={manualPaymentAction} submitLabel="Registrar pago">
              {hidden}
              <div className="grid grid-cols-2 gap-2">
                <Field label="Monto ($)">
                  <Input name="amount" {...moneyInputProps} defaultValue={contract ? String(contract.monthlyPriceCents / 100) : ""} required />
                </Field>
                <Field label="Fecha del pago">
                  <Input type="date" name="paidAt" defaultValue={today} max={today} required />
                </Field>
              </div>
              <Field label="Nota">
                <Input name="note" placeholder="Transferencia, efectivo…" />
              </Field>
              <p className="text-xs text-neutral-500">Deja al comercio al día y lo reactiva si estaba suspendido por falta de pago.</p>
            </ActionForm>
          </Details>
          <Details summary="Dar días de gracia">
            <ActionForm action={grantGraceAction} submitLabel="Guardar prórroga" variant="secondary">
              {hidden}
              <Field label="No suspender hasta" hint="Inclusive">
                <Input type="date" name="until" min={today} required />
              </Field>
            </ActionForm>
          </Details>
          {sub && configured && (
            <Details summary="Actualizar monto">
              <ActionForm action={updateAmountAction} submitLabel="Actualizar monto" variant="secondary">
                {hidden}
                <p className="text-xs text-neutral-500">Envía a Mercado Pago el total mensual actual de la contratación ({contract ? formatMoney(contract.monthlyPriceCents) : "—"}), para la suscripción vigente y para nuevos suscriptores.</p>
              </ActionForm>
            </Details>
          )}
          {merchant.billingStatus === "suspended" ? (
            <Details summary="Reactivar (sin cobrar)">
              <ActionForm action={reactivateBillingAction} submitLabel="Reactivar" variant="secondary">
                {hidden}
                <p className="text-xs text-neutral-500">El comercio vuelve a operar y queda al día.</p>
              </ActionForm>
            </Details>
          ) : (
            <Details summary="Suspender por falta de pago">
              <ActionForm action={suspendBillingAction} submitLabel="Suspender" variant="danger">
                {hidden}
                <Field label="Motivo">
                  <Input name="reason" />
                </Field>
                <p className="text-xs text-neutral-500">El comercio deja de operar hasta que se registre un pago.</p>
              </ActionForm>
            </Details>
          )}
          {sub && sub.status !== "cancelled" && configured && (
            <Details summary="Cancelar suscripción">
              <ActionForm action={cancelSubscriptionAction} submitLabel="Cancelar suscripción" variant="danger">
                {hidden}
                <p className="text-xs text-neutral-500">Cancela el débito automático en Mercado Pago. Si la contratación sigue activa, el comercio pasa a mora.</p>
              </ActionForm>
            </Details>
          )}
        </div>
      </div>
    </Card>
  );
}
