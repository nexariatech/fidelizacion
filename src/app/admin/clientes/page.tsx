import Link from "next/link";
import { FilterBar, FilterField, Table, Td } from "@/components/commercial";
import { isUuid, queryString } from "@/components/crm/admin-filters";
import { Badge, Card, Input, Select } from "@/components/ui";
import { formatDayAr } from "@/lib/format";
import { formatDni } from "@/server/domain/dni";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listCustomers, listMerchantsAdmin } from "@/server/services/commercial/queries";

type Search = Promise<{ q?: string; estado?: string; comercio?: string }>;

export default async function AdminCustomers({ searchParams }: { searchParams: Search }) {
  await requireStaffPermission("admin.customers");
  const sp = await searchParams;
  const db = getDb();
  const [rows, merchants] = await Promise.all([
    listCustomers(db, { q: sp.q, status: sp.estado, merchantId: isUuid(sp.comercio) ? sp.comercio : undefined }),
    listMerchantsAdmin(db, {}),
  ]);
  const operating = merchants.filter((m) => m.customers > 0);
  return (
    <>
      <h1 className="text-2xl font-semibold">Clientes</h1>
      <FilterBar exportHref={`/admin/exportar/clientes${queryString(sp)}`}>
        <FilterField label="Buscar">
          <Input name="q" defaultValue={sp.q} placeholder="Nombre, DNI, email o teléfono" />
        </FilterField>
        <FilterField label="Estado">
          <Select name="estado" defaultValue={sp.estado ?? ""}>
            <option value="">Todos</option>
            <option value="active">Activos</option>
            <option value="blocked">Bloqueados</option>
          </Select>
        </FilterField>
        <FilterField label="Comercio">
          <Select name="comercio" defaultValue={sp.comercio ?? ""}>
            <option value="">Todos</option>
            {operating.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.customers})
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>
      <Card>
        <Table head={["Cliente", "DNI", "Contacto", "Comercios", "Alta", "Estado"]}>
          {rows.map((c) => (
            <tr key={c.id}>
              <Td>
                <Link className="font-medium text-indigo-700 hover:underline" href={`/admin/clientes/${c.id}`}>
                  {c.fullName}
                </Link>
                {!c.hasAccount && <span className="block text-xs text-neutral-500">Alta en caja, sin cuenta online</span>}
              </Td>
              <Td>{c.dni ? formatDni(c.dni) : "—"}</Td>
              <Td>
                {c.email ?? "—"}
                {c.phone && <span className="block text-xs text-neutral-500">{c.phone}</span>}
              </Td>
              <Td className="tabular-nums">{c.merchants}</Td>
              <Td>{formatDayAr(c.createdAt)}</Td>
              <Td>{c.status === "blocked" ? <Badge tone="red">Bloqueado</Badge> : <Badge tone="green">Activo</Badge>}</Td>
            </tr>
          ))}
        </Table>
        {rows.length === 500 && <p className="mt-2 text-xs text-neutral-500">Se muestran los 500 más recientes: usá la búsqueda.</p>}
      </Card>
    </>
  );
}
