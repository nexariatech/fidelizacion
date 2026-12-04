import Link from "next/link";
import { saveZoneAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Details, Table, Td } from "@/components/commercial";
import { Badge, Card, Field, Input } from "@/components/ui";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listZones } from "@/server/services/commercial/queries";

export default async function AdminZones() {
  await requireStaffPermission("admin.sellers");
  const zones = await listZones(getDb());
  return (
    <>
      <h1 className="text-2xl font-semibold">Zonas y territorios</h1>
      <Card>
        <Table head={["Zona", "Comercios", "Vendedores", "Estado", ""]} empty="Todavía no hay zonas.">
          {zones.map((z) => (
            <tr key={z.id}>
              <Td>
                <span className="font-medium">{z.name}</span>
                {z.description && <span className="block text-xs text-neutral-500">{z.description}</span>}
              </Td>
              <Td>
                <Link className="text-indigo-700 hover:underline" href={`/admin/comercios?zona=${z.id}`}>
                  {z.merchants}
                </Link>
              </Td>
              <Td>{z.sellers.join(", ") || "—"}</Td>
              <Td>{z.active ? <Badge tone="green">Activa</Badge> : <Badge>Inactiva</Badge>}</Td>
              <Td>
                <Details summary="Editar">
                  <ActionForm action={saveZoneAction} submitLabel="Guardar" variant="secondary">
                    <input type="hidden" name="zoneId" value={z.id} />
                    <Field label="Nombre">
                      <Input name="name" defaultValue={z.name} required />
                    </Field>
                    <Field label="Descripción">
                      <Input name="description" defaultValue={z.description ?? ""} />
                    </Field>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="active" defaultChecked={z.active} /> Activa
                    </label>
                  </ActionForm>
                </Details>
              </Td>
            </tr>
          ))}
        </Table>
        <div className="mt-4">
          <ActionForm action={saveZoneAction} submitLabel="Crear zona">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nombre">
                <Input name="name" required placeholder="Palermo, Zona Norte…" />
              </Field>
              <Field label="Descripción (barrios, límites)">
                <Input name="description" />
              </Field>
            </div>
          </ActionForm>
        </div>
        <p className="mt-3 text-xs text-neutral-500">Las zonas se asignan a vendedores desde su ficha y a comercios desde la suya.</p>
      </Card>
    </>
  );
}
