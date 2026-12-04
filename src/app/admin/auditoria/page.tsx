import { FilterBar, FilterField } from "@/components/commercial";
import { isUuid, queryString } from "@/components/crm/admin-filters";
import { AuditList } from "@/components/crm/audit-list";
import { Card, Input, Select } from "@/components/ui";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { parsePeriod } from "@/server/services/commercial/period";
import { auditFor, listStaffUsers } from "@/server/services/commercial/queries";

type Search = Promise<{ desde?: string; hasta?: string; usuario?: string; entidad?: string; accion?: string; comercio?: string }>;

const entities = {
  merchant: "Comercios",
  seller_assignment: "Asignaciones",
  visit: "Visitas",
  contract: "Contrataciones",
  staff_user: "Usuarios",
  customer: "Clientes",
  plan: "Planes",
  zone: "Zonas",
  merchant_incident: "Inconvenientes",
  purchase: "Compras",
  redemption: "Canjes",
};

export default async function AdminAudit({ searchParams }: { searchParams: Search }) {
  await requireStaffPermission("admin.audit");
  const sp = await searchParams;
  const db = getDb();
  const period = sp.desde || sp.hasta ? parsePeriod(sp.desde, sp.hasta) : undefined;
  const [rows, { users }] = await Promise.all([
    auditFor(
      db,
      {
        period,
        actorId: isUuid(sp.usuario) ? sp.usuario : undefined,
        entityType: sp.entidad || undefined,
        action: sp.accion || undefined,
        merchantId: isUuid(sp.comercio) ? sp.comercio : undefined,
      },
      500,
    ),
    listStaffUsers(db),
  ]);
  return (
    <>
      <h1 className="text-2xl font-semibold">Auditoría</h1>
      <FilterBar exportHref={`/admin/exportar/auditoria${queryString(sp)}`}>
        <FilterField label="Desde">
          <Input type="date" name="desde" defaultValue={sp.desde} />
        </FilterField>
        <FilterField label="Hasta">
          <Input type="date" name="hasta" defaultValue={sp.hasta} />
        </FilterField>
        <FilterField label="Usuario">
          <Select name="usuario" defaultValue={sp.usuario ?? ""}>
            <option value="">Todos</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Sobre">
          <Select name="entidad" defaultValue={sp.entidad ?? ""}>
            <option value="">Todo</option>
            {Object.entries(entities).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Acción contiene">
          <Input name="accion" defaultValue={sp.accion} placeholder="status, deactivated…" />
        </FilterField>
      </FilterBar>
      <Card>
        <AuditList entries={rows} showMerchant />
        {rows.length === 500 && <p className="mt-2 text-xs text-neutral-500">Se muestran las 500 más recientes. Acotá con filtros o exportá.</p>}
      </Card>
    </>
  );
}
