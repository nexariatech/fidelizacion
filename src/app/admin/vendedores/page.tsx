import Link from "next/link";
import { inviteStaffAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Details, Table, Td } from "@/components/commercial";
import { PeriodFilters } from "@/components/crm/admin-filters";
import { Badge, Card, Field, Input } from "@/components/ui";
import { roleLabels } from "@/server/domain/permissions";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { parsePeriod } from "@/server/services/commercial/period";
import { assignableSellers, listSellers } from "@/server/services/commercial/queries";

type Search = Promise<{ desde?: string; hasta?: string }>;

export default async function AdminSellers({ searchParams }: { searchParams: Search }) {
  await requireStaffPermission("admin.sellers");
  const sp = await searchParams;
  const db = getDb();
  const period = parsePeriod(sp.desde, sp.hasta);
  const [rows, sellers] = await Promise.all([listSellers(db, period), assignableSellers(db)]);
  return (
    <>
      <h1 className="text-2xl font-semibold">Vendedores</h1>
      <Details summary="Dar de alta un vendedor">
        <ActionForm action={inviteStaffAction} submitLabel="Dar de alta">
          <input type="hidden" name="role" value="seller" />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Nombre">
              <Input name="fullName" required />
            </Field>
            <Field label="Email" hint="Con este email entra a la app (Google o link)">
              <Input name="email" type="email" required />
            </Field>
            <Field label="Teléfono">
              <Input name="phone" type="tel" />
            </Field>
          </div>
        </ActionForm>
      </Details>
      <PeriodFilters sp={sp} sellers={sellers} />
      <Card>
        <Table head={["Vendedor", "Zonas", "Cartera", "Temporales", "Visitas", "Pendientes", "Contrataciones", "Estado"]}>
          {rows.map((s) => (
            <tr key={s.id} className={s.active ? "" : "text-neutral-400"}>
              <Td>
                <Link className="font-medium text-indigo-700 hover:underline" href={`/admin/vendedores/${s.id}`}>
                  {s.fullName}
                </Link>
                <span className="block text-xs text-neutral-500">
                  {s.email}
                  {s.platformRole === "admin" ? ` · ${roleLabels.admin}` : ""}
                </span>
              </Td>
              <Td>{s.zones.join(", ") || "—"}</Td>
              <Td className="tabular-nums">{s.portfolio}</Td>
              <Td className="tabular-nums">{s.temporary}</Td>
              <Td className="tabular-nums">{s.visitsDone}</Td>
              <Td className="tabular-nums">{s.visitsPending}</Td>
              <Td className="tabular-nums">{s.contracts}</Td>
              <Td>{s.active ? <Badge tone="green">Activo</Badge> : <Badge tone="red">Baja</Badge>}</Td>
            </tr>
          ))}
        </Table>
        <p className="mt-3 text-xs text-neutral-500">Visitas y contrataciones del período elegido. Las invitaciones pendientes están en Usuarios y permisos.</p>
      </Card>
    </>
  );
}
