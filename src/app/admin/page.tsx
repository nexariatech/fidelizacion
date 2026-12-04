import Link from "next/link";
import { redirect } from "next/navigation";
import { Bar, Stat, Table, Td } from "@/components/commercial";
import { PeriodFilters, isUuid } from "@/components/crm/admin-filters";
import { Card } from "@/components/ui";
import { commercialStatusLabels, percent } from "@/lib/commercial-labels";
import { formatDayAr, formatMoney } from "@/lib/format";
import { hasPermission } from "@/server/auth/context";
import { requireAdminArea } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { parsePeriod } from "@/server/services/commercial/period";
import { assignableSellers, dashboard, listZones } from "@/server/services/commercial/queries";

type Search = Promise<{ desde?: string; hasta?: string; vendedor?: string; zona?: string }>;

export default async function AdminDashboard({ searchParams }: { searchParams: Search }) {
  const { staff } = await requireAdminArea();
  if (!hasPermission(staff, "admin.dashboard")) {
    // Sin tablero: a la primera sección que tenga.
    const first = (["admin.merchants", "admin.sellers", "admin.visits", "admin.contracts", "admin.customers", "admin.users", "admin.audit"] as const).find((p) =>
      hasPermission(staff, p),
    );
    const paths = {
      "admin.merchants": "/admin/comercios",
      "admin.sellers": "/admin/vendedores",
      "admin.visits": "/admin/visitas",
      "admin.contracts": "/admin/contrataciones",
      "admin.customers": "/admin/clientes",
      "admin.users": "/admin/usuarios",
      "admin.audit": "/admin/auditoria",
    };
    redirect(first ? paths[first] : "/inicio");
  }
  const sp = await searchParams;
  const db = getDb();
  const period = parsePeriod(sp.desde, sp.hasta);
  const filters = { period, sellerId: isUuid(sp.vendedor) ? sp.vendedor : undefined, zoneId: isUuid(sp.zona) ? sp.zona : undefined };
  const [d, sellers, zones] = await Promise.all([dashboard(db, filters), assignableSellers(db), listZones(db)]);
  const maxContracts = Math.max(1, ...d.sellers.map((s) => s.contracts));
  const statusOrder = ["potential", "negotiating", "contracted", "active", "suspended", "terminated"];

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Tablero</h1>
        <p className="text-sm text-neutral-500">
          {formatDayAr(period.fromDate)} al {formatDayAr(period.toDate)}
        </p>
      </div>
      <PeriodFilters sp={sp} sellers={sellers} zones={zones} />

      <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Comercios registrados" value={d.merchants.total} hint={`${d.merchants.newInPeriod} nuevos en el período`} href="/admin/comercios" />
        <Stat
          label="Activos / pendientes / inactivos"
          value={`${d.merchants.byStatus.active ?? 0} / ${(d.merchants.byStatus.potential ?? 0) + (d.merchants.byStatus.negotiating ?? 0) + (d.merchants.byStatus.contracted ?? 0)} / ${(d.merchants.byStatus.suspended ?? 0) + (d.merchants.byStatus.terminated ?? 0)}`}
        />
        <Stat label="Clientes registrados" value={d.customers.total} hint={`${d.customers.inPeriod} nuevos · ${d.customers.blocked} bloqueados`} href="/admin/clientes" />
        <Stat label="Vendedores activos" value={d.activeSellers} href="/admin/vendedores" />
        <Stat label="Contrataciones del período" value={d.contracts.signed} hint={`${d.contracts.pending} pendientes de validar`} href="/admin/contrataciones" />
        <Stat label="Visitas realizadas" value={d.visits.done} hint={`${d.visits.failed} fallidas · ${d.visits.cancelled} canceladas`} href="/admin/visitas" />
        <Stat label="Visitas pendientes" value={d.visits.pending} hint={`${d.visits.overdue} vencidas`} href="/admin/visitas?estado=scheduled" />
        <Stat label="Conversión visita → contratación" value={percent(d.conversion)} hint="Comercios contratados / visitados en el período" />
        <Stat label="Bajas de contrataciones" value={d.contracts.terminated} hint="En el período" />
        <Stat label="Abono mensual activo" value={formatMoney(d.contracts.mrrCents)} hint={`${d.contracts.active} contrataciones activas`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Comercios por estado">
          <ul className="space-y-2 text-sm">
            {statusOrder.map((s) => (
              <li key={s}>
                <Link href={`/admin/comercios?estado=${s}`} className="flex items-center gap-3 hover:text-brand-700">
                  <span className="w-36">{commercialStatusLabels[s].label}</span>
                  <span className="flex-1">
                    <Bar value={d.merchants.byStatus[s] ?? 0} max={Math.max(1, d.merchants.total)} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Rendimiento por vendedor">
          <Table head={["Vendedor", "Cartera", "Visitas", "Pend.", "Contrat.", ""]} empty="No hay vendedores.">
            {d.sellers.map((s) => (
              <tr key={s.id} className={s.active ? "" : "text-neutral-400"}>
                <Td>
                  <Link className="text-brand-700 hover:underline" href={`/admin/vendedores/${s.id}`}>
                    {s.fullName}
                  </Link>
                </Td>
                <Td className="tabular-nums">{s.portfolio}</Td>
                <Td className="tabular-nums">{s.visitsDone}</Td>
                <Td className="tabular-nums">{s.visitsPending}</Td>
                <Td className="tabular-nums">{s.contracts}</Td>
                <Td className="w-28">
                  <Bar value={s.contracts} max={maxContracts} label=" " />
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
