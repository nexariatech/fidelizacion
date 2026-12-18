import Link from "next/link";
import { graceDaysAction } from "@/app/actions/billing";
import { ActionForm } from "@/components/action-form";
import { BillingStatus, FilterBar, FilterField, Stat, SubscriptionStatus, Table, Td } from "@/components/commercial";
import { isUuid, queryString } from "@/components/crm/admin-filters";
import { Card, Field, Input, Select } from "@/components/ui";
import { billingStatusLabels } from "@/lib/commercial-labels";
import { formatDayAr, formatMoney } from "@/lib/format";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { isMercadoPagoConfigured } from "@/server/integrations/mercadopago";
import { billingOverview } from "@/server/services/commercial/billing";
import { assignableSellers, listZones } from "@/server/services/commercial/queries";

type Search = Promise<{ estado?: string; zona?: string; vendedor?: string }>;

export default async function AdminBilling({ searchParams }: { searchParams: Search }) {
  const { staff } = await requireStaffPermission("admin.billing");
  const sp = await searchParams;
  const db = getDb();
  const [overview, sellers, zones] = await Promise.all([
    billingOverview(db, staff, { status: sp.estado, zoneId: isUuid(sp.zona) ? sp.zona : undefined, sellerId: isUuid(sp.vendedor) ? sp.vendedor : undefined }),
    assignableSellers(db),
    listZones(db),
  ]);
  const { summary, rows, graceDays } = overview;
  return (
    <>
      <h1 className="text-2xl font-semibold">Cobranzas</h1>
      {!isMercadoPagoConfigured() && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">Mercado Pago no está configurado: faltan MERCADOPAGO_ACCESS_TOKEN y MERCADOPAGO_WEBHOOK_SECRET. Solo se pueden registrar pagos manuales.</p>
      )}
      <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Cobrado este mes" value={formatMoney(summary.collectedCents)} />
        <Stat label="En mora" value={summary.pastDueCount} hint={formatMoney(summary.pastDueCents)} href="/admin/cobranzas?estado=past_due" />
        <Stat label="Suspendidos" value={summary.suspendedCount} href="/admin/cobranzas?estado=suspended" />
        <Stat label="Sin débito" value={summary.withoutDebitCount} href="/admin/cobranzas?estado=sin_debito" />
      </div>

      <FilterBar exportHref={`/admin/exportar/cobranzas${queryString(sp)}`}>
        <FilterField label="Estado">
          <Select name="estado" defaultValue={sp.estado ?? ""}>
            <option value="">Todos</option>
            {Object.entries(billingStatusLabels).map(([v, { label }]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
            <option value="sin_debito">Sin débito activo</option>
          </Select>
        </FilterField>
        <FilterField label="Zona">
          <Select name="zona" defaultValue={sp.zona ?? ""}>
            <option value="">Todas</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Vendedor">
          <Select name="vendedor" defaultValue={sp.vendedor ?? ""}>
            <option value="">Todos</option>
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>

      <Card>
        <Table head={["Comercio", "Plan", "Monto/mes", "Cobranza", "Débito", "Días de mora", "Último pago", "Vendedor", "Zona"]} empty="No hay comercios con contratación activa para esos filtros.">
          {rows.map((r) => (
            <tr key={r.contractId}>
              <Td>
                <Link className="font-medium text-brand-700 hover:underline" href={`/admin/comercios/${r.merchantId}`}>
                  {r.merchantName}
                </Link>
              </Td>
              <Td>{r.planName}</Td>
              <Td className="tabular-nums">{formatMoney(r.monthlyPriceCents)}</Td>
              <Td>
                <BillingStatus value={r.billingStatus} />
              </Td>
              <Td>{r.subscriptionStatus ? <SubscriptionStatus value={r.subscriptionStatus} /> : <span className="text-neutral-500">Sin suscripción</span>}</Td>
              <Td className="tabular-nums">{r.daysPastDue ?? "—"}</Td>
              <Td>{formatDayAr(r.lastPaymentAt)}</Td>
              <Td>{r.sellerName ?? "—"}</Td>
              <Td>{r.zoneName ?? "—"}</Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Configuración">
        <ActionForm action={graceDaysAction} submitLabel="Guardar" variant="secondary">
          <Field label="Días de gracia" hint="Pasados estos días desde el primer pago rechazado, el comercio se suspende (el proceso corre una vez por día).">
            <Input type="number" name="graceDays" min={0} max={90} defaultValue={graceDays} required className="w-28" />
          </Field>
        </ActionForm>
      </Card>
    </>
  );
}
