import Link from "next/link";
import { BillingStatus, CommercialStatus, FilterBar, FilterField } from "@/components/commercial";
import { Badge, ButtonLink, Card, Empty, Input, Select } from "@/components/ui";
import { assignmentKindLabels, commercialStatusLabels, visitPurposeLabels, visitResultLabels } from "@/lib/commercial-labels";
import { formatDayAr, formatWhen } from "@/lib/format";
import { requireSellerArea } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { sellerPortfolio } from "@/server/services/commercial/queries";

type Search = Promise<{ q?: string; estado?: string; proposito?: string }>;

export default async function SellerMerchants({ searchParams }: { searchParams: Search }) {
  const { staff } = await requireSellerArea();
  const sp = await searchParams;
  const rows = await sellerPortfolio(getDb(), staff, { q: sp.q, status: sp.estado, purpose: sp.proposito });
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Mis comercios</h1>
        <ButtonLink href="/vendedor/comercios/nuevo">Nuevo comercio</ButtonLink>
      </div>
      <FilterBar>
        <FilterField label="Buscar">
          <Input name="q" defaultValue={sp.q} placeholder="Nombre o dirección" />
        </FilterField>
        <FilterField label="Estado">
          <Select name="estado" defaultValue={sp.estado ?? ""}>
            <option value="">Todos</option>
            {Object.entries(commercialStatusLabels).map(([v, { label }]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Próxima visita">
          <Select name="proposito" defaultValue={sp.proposito ?? ""}>
            <option value="">Cualquiera</option>
            {Object.entries(visitPurposeLabels).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>
      <Card>
        {rows.length === 0 ? (
          <Empty>No hay comercios con esos filtros. Podés dar de alta uno nuevo.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/vendedor/comercios/${r.id}`} className="block space-y-1 py-3 hover:bg-neutral-50">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    <CommercialStatus value={r.commercialStatus} />
                    {r.billingStatus !== "none" && <BillingStatus value={r.billingStatus} />}
                    {r.access !== "titular" && (
                      <Badge tone="amber">
                        {assignmentKindLabels[r.access]}
                        {r.endsAt ? ` hasta ${formatDayAr(r.endsAt)}` : ""}
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-neutral-500">
                    {[r.address, r.city].filter(Boolean).join(", ") || "Sin dirección"}
                    {r.contactName ? ` · ${r.contactName}` : ""}
                  </p>
                  <p className="text-xs text-neutral-500">
                    {r.nextVisit ? `Próxima: ${formatWhen(r.nextVisit.scheduledFor)} (${visitPurposeLabels[r.nextVisit.purpose]})` : "Sin visita programada"}
                    {r.lastVisit ? ` · Última: ${formatDayAr(r.lastVisit.doneAt)} (${visitResultLabels[r.lastVisit.result]?.label ?? r.lastVisit.result})` : ""}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
