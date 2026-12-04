import Link from "next/link";
import { CommercialStatus, FilterBar, FilterField, Table, Td } from "@/components/commercial";
import { queryString } from "@/components/crm/admin-filters";
import { MerchantMap, statusColors } from "@/components/merchant-map";
import { Badge, ButtonLink, Card, Input, Select } from "@/components/ui";
import { commercialStatusLabels } from "@/lib/commercial-labels";
import { formatDayAr } from "@/lib/format";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { assignableSellers, listMerchantsAdmin, listZones } from "@/server/services/commercial/queries";

type Search = Promise<{ q?: string; estado?: string; vendedor?: string; zona?: string; vista?: string }>;

export default async function AdminMerchants({ searchParams }: { searchParams: Search }) {
  await requireStaffPermission("admin.merchants");
  const sp = await searchParams;
  const db = getDb();
  const [rows, sellers, zones] = await Promise.all([
    listMerchantsAdmin(db, { q: sp.q, status: sp.estado, sellerId: sp.vendedor, zoneId: sp.zona }),
    assignableSellers(db),
    listZones(db),
  ]);
  const filters = { q: sp.q, estado: sp.estado, vendedor: sp.vendedor, zona: sp.zona };
  const map = sp.vista === "mapa";
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Comercios ({rows.length})</h1>
        <div className="flex gap-2">
          <ButtonLink variant="secondary" href={`/admin/comercios${queryString({ ...filters, vista: map ? undefined : "mapa" })}`}>
            {map ? "Ver listado" : "Ver mapa"}
          </ButtonLink>
          <ButtonLink href="/admin/comercios/nuevo">Nuevo comercio</ButtonLink>
        </div>
      </div>
      <FilterBar exportHref={`/admin/exportar/comercios${queryString(filters)}`}>
        {map && <input type="hidden" name="vista" value="mapa" />}
        <FilterField label="Buscar">
          <Input name="q" defaultValue={sp.q} placeholder="Nombre, dirección, contacto, CUIT" />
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
        <FilterField label="Vendedor titular">
          <Select name="vendedor" defaultValue={sp.vendedor ?? ""}>
            <option value="">Todos</option>
            <option value="none">Sin titular</option>
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Zona">
          <Select name="zona" defaultValue={sp.zona ?? ""}>
            <option value="">Todas</option>
            <option value="none">Sin zona</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>
      {map ? (
        <MerchantMap
          height={560}
          markers={rows
            .filter((r) => r.lat != null && r.lng != null)
            .map((r) => ({
              id: r.id,
              name: r.name,
              lat: r.lat!,
              lng: r.lng!,
              href: `/admin/comercios/${r.id}`,
              color: statusColors[r.commercialStatus],
              subtitle: `${commercialStatusLabels[r.commercialStatus].label}${r.sellerName ? ` · ${r.sellerName}` : ""}`,
            }))}
        />
      ) : (
        <Card>
          <Table head={["Comercio", "Estado", "Titular", "Zona", "Contacto", "Clientes", "Última visita"]}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Link className="font-medium text-indigo-700 hover:underline" href={`/admin/comercios/${r.id}`}>
                    {r.name}
                  </Link>
                  <span className="block text-xs text-neutral-500">{[r.address, r.city].filter(Boolean).join(", ")}</span>
                  {r.openIncidents > 0 && <Badge tone="red">{r.openIncidents} inconveniente(s)</Badge>}
                </Td>
                <Td>
                  <CommercialStatus value={r.commercialStatus} />
                </Td>
                <Td>{r.sellerName ?? <Badge tone="amber">Sin titular</Badge>}</Td>
                <Td>{r.zoneName ?? "—"}</Td>
                <Td>
                  {r.contactName ?? "—"}
                  {r.contactPhone && <span className="block text-xs text-neutral-500">{r.contactPhone}</span>}
                </Td>
                <Td className="tabular-nums">{r.customers}</Td>
                <Td>{formatDayAr(r.lastVisitAt)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </>
  );
}
