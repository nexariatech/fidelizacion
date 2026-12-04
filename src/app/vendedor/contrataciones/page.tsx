import Link from "next/link";
import { ContractStatus, FilterBar, FilterField, Stat, Table, Td } from "@/components/commercial";
import { Card, Input, Select } from "@/components/ui";
import { contractStatusLabels } from "@/lib/commercial-labels";
import { formatDayAr, formatMoney } from "@/lib/format";
import { requireSellerArea } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { parsePeriod } from "@/server/services/commercial/period";
import { contractStats, listContracts } from "@/server/services/commercial/queries";

type Search = Promise<{ desde?: string; hasta?: string; estado?: string }>;

export default async function SellerContracts({ searchParams }: { searchParams: Search }) {
  const { staff } = await requireSellerArea();
  const sp = await searchParams;
  const db = getDb();
  const all = await listContracts(db, { sellerId: staff.staffUserId });
  const period = sp.desde || sp.hasta ? parsePeriod(sp.desde, sp.hasta) : undefined;
  const rows = await listContracts(db, { sellerId: staff.staffUserId, period, status: sp.estado || undefined });
  const totals = contractStats(all);
  const inPeriod = contractStats(rows);
  return (
    <>
      <h1 className="text-2xl font-semibold">Mis contrataciones</h1>
      <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Comercios incorporados" value={totals.merchants} />
        <Stat label="Pendientes de validación" value={totals.pending} />
        <Stat label="Activas" value={totals.active} />
        <Stat label="Dadas de baja" value={totals.terminated} />
        <Stat label="En el filtro" value={inPeriod.total} />
      </div>
      <FilterBar>
        <FilterField label="Desde">
          <Input type="date" name="desde" defaultValue={sp.desde} />
        </FilterField>
        <FilterField label="Hasta">
          <Input type="date" name="hasta" defaultValue={sp.hasta} />
        </FilterField>
        <FilterField label="Estado">
          <Select name="estado" defaultValue={sp.estado ?? ""}>
            <option value="">Todos</option>
            {Object.entries(contractStatusLabels).map(([v, { label }]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>
      <Card>
        <Table head={["Comercio", "Plan", "Estado", "Firmada", "Activada", "Precio/mes"]} empty="Todavía no cargaste contrataciones.">
          {rows.map((c) => (
            <tr key={c.id}>
              <Td>
                <Link className="text-brand-700 hover:underline" href={`/vendedor/comercios/${c.merchantId}`}>
                  {c.merchantName}
                </Link>
              </Td>
              <Td>{c.planName}</Td>
              <Td>
                <ContractStatus value={c.status} />
              </Td>
              <Td>{formatDayAr(c.signedAt)}</Td>
              <Td>{formatDayAr(c.activatedAt)}</Td>
              <Td className="tabular-nums">{formatMoney(c.monthlyPriceCents)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
