import Link from "next/link";
import { Bar, Table, Td } from "@/components/commercial";
import { PeriodFilters, isUuid, queryString } from "@/components/crm/admin-filters";
import { Card } from "@/components/ui";
import { commercialStatusLabels, percent } from "@/lib/commercial-labels";
import { formatDayAr, formatMoney } from "@/lib/format";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { addDays, parsePeriod, todayAr } from "@/server/services/commercial/period";
import { assignableSellers, listZones, reports } from "@/server/services/commercial/queries";

type Search = Promise<{ desde?: string; hasta?: string; vendedor?: string; zona?: string }>;

function ExportLink({ report, qs }: { report: string; qs: string }) {
  return (
    <a href={`/admin/exportar/${report}${qs}`} className="text-sm font-medium text-indigo-700 hover:underline">
      CSV
    </a>
  );
}

export default async function AdminReports({ searchParams }: { searchParams: Search }) {
  await requireStaffPermission("admin.dashboard");
  const sp = await searchParams;
  // Por defecto, los últimos 12 meses (las evoluciones necesitan historia).
  const period = parsePeriod(sp.desde ?? `${addDays(todayAr(), -365).slice(0, 8)}01`, sp.hasta);
  const qs = queryString({ desde: period.fromDate, hasta: period.toDate, vendedor: sp.vendedor, zona: sp.zona });
  const db = getDb();
  const [r, sellers, zones] = await Promise.all([
    reports(db, { period, sellerId: isUuid(sp.vendedor) ? sp.vendedor : undefined, zoneId: isUuid(sp.zona) ? sp.zona : undefined }),
    assignableSellers(db),
    listZones(db),
  ]);
  const months = [...new Set([...r.portfolioByMonth, ...r.customersByMonth, ...r.membershipsByMonth].map((x) => x.month))].sort();
  const get = (list: { month: string; created: number }[], m: string) => list.find((x) => x.month === m)?.created ?? 0;
  const maxSigned = Math.max(1, ...r.contractsByMonth.map((x) => x.signed));
  const maxEvolution = Math.max(1, ...months.map((m) => Math.max(get(r.customersByMonth, m), get(r.membershipsByMonth, m))));

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Reportes</h1>
        <p className="text-sm text-neutral-500">
          {formatDayAr(period.fromDate)} al {formatDayAr(period.toDate)}
        </p>
      </div>
      <PeriodFilters sp={{ ...sp, desde: period.fromDate, hasta: period.toDate }} sellers={sellers} zones={zones} exportHref={`/admin/exportar/vendedores${qs}`} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Ventas y contrataciones por mes" action={<ExportLink report="contrataciones-por-mes" qs={qs} />}>
          <Table head={["Mes", "Contrataciones", "", "Abono ($/mes)"]} empty="Sin contrataciones en el período.">
            {r.contractsByMonth.map((x) => (
              <tr key={x.month}>
                <Td>{x.month}</Td>
                <Td className="tabular-nums">
                  {x.signed}
                  {x.terminated > 0 && <span className="text-xs text-red-600"> ({x.terminated} baja)</span>}
                </Td>
                <Td className="w-32">
                  <Bar value={x.signed} max={maxSigned} label=" " />
                </Td>
                <Td className="tabular-nums">{formatMoney(x.mrrCents)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Contrataciones por vendedor" action={<ExportLink report="contrataciones-por-vendedor" qs={qs} />}>
          <Table head={["Vendedor", "Total", "Activas", "Pend.", "Abono activo"]} empty="Sin contrataciones.">
            {r.contractsBySeller.map((x) => (
              <tr key={x.sellerId}>
                <Td>
                  <Link className="text-indigo-700 hover:underline" href={`/admin/vendedores/${x.sellerId}`}>
                    {x.sellerName}
                  </Link>
                </Td>
                <Td className="tabular-nums">{x.signed}</Td>
                <Td className="tabular-nums">{x.active}</Td>
                <Td className="tabular-nums">{x.pending}</Td>
                <Td className="tabular-nums">{formatMoney(x.mrrCents)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Visitas y efectividad por vendedor" action={<ExportLink report="visitas-por-vendedor" qs={qs} />}>
          <Table head={["Vendedor", "Visitas", "Exitosas", "Fallidas", "Rechazos", "Contrat.", "Efectividad"]} empty="Sin visitas en el período.">
            {r.visitsBySeller.map((x) => (
              <tr key={x.sellerId}>
                <Td>{x.sellerName}</Td>
                <Td className="tabular-nums">{x.done}</Td>
                <Td className="tabular-nums">{x.successful}</Td>
                <Td className="tabular-nums">{x.failed}</Td>
                <Td className="tabular-nums">{x.rejected}</Td>
                <Td className="tabular-nums">{x.contracted}</Td>
                <Td className="tabular-nums">{percent(x.done ? x.contracted / x.done : null)}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-neutral-500">Efectividad: visitas con contratación concretada sobre visitas realizadas.</p>
        </Card>
        <Card title="Comercios por zona" action={<ExportLink report="comercios-por-zona" qs={qs} />}>
          <Table head={["Zona", "Total", "Nuevos", "Activos", "Potenciales", "Inactivos"]} empty="Sin comercios.">
            {r.merchantsByZone.map((x) => (
              <tr key={x.zoneName}>
                <Td>{x.zoneName}</Td>
                <Td className="tabular-nums">{x.total}</Td>
                <Td className="tabular-nums">{x.newInPeriod}</Td>
                <Td className="tabular-nums">{x.active}</Td>
                <Td className="tabular-nums">{x.prospects}</Td>
                <Td className="tabular-nums">{x.inactive}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Evolución de cartera, clientes y vinculaciones" action={<ExportLink report="evolucion" qs={qs} />}>
          <Table head={["Mes", "Comercios nuevos", "Clientes nuevos", "Vinculaciones", ""]} empty="Sin datos en el período.">
            {months.map((m) => (
              <tr key={m}>
                <Td>{m}</Td>
                <Td className="tabular-nums">{get(r.portfolioByMonth, m)}</Td>
                <Td className="tabular-nums">{get(r.customersByMonth, m)}</Td>
                <Td className="tabular-nums">{get(r.membershipsByMonth, m)}</Td>
                <Td className="w-28">
                  <Bar value={get(r.membershipsByMonth, m)} max={maxEvolution} label=" " />
                </Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-neutral-500">Vinculación: un cliente que se suma a un comercio. Un mismo cliente puede estar en varios.</p>
        </Card>
        <Card title="Clientes asociados por comercio" action={<ExportLink report="clientes-por-comercio" qs={qs} />}>
          <Table head={["Comercio", "Estado", "Clientes", "Nuevos"]} empty="Ningún comercio opera todavía.">
            {r.customersByMerchant.map((x) => (
              <tr key={x.merchantId}>
                <Td>
                  <Link className="text-indigo-700 hover:underline" href={`/admin/comercios/${x.merchantId}`}>
                    {x.merchantName}
                  </Link>
                </Td>
                <Td>{commercialStatusLabels[x.commercialStatus]?.label}</Td>
                <Td className="tabular-nums">{x.customers}</Td>
                <Td className="tabular-nums">{x.newInPeriod}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
