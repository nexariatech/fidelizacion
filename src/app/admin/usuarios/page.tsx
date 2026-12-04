import Link from "next/link";
import {
  cancelInvitationAction,
  deactivateStaffUserAction,
  inviteStaffAction,
  reactivateStaffUserAction,
  updateStaffUserAction,
} from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Details, FilterBar, FilterField } from "@/components/commercial";
import { Badge, Card, Field, Input, Select } from "@/components/ui";
import { formatDayAr } from "@/lib/format";
import { allPermissions, effectivePermissions, permissionLabels, roleDefaults, roleLabels } from "@/server/domain/permissions";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listStaffUsers } from "@/server/services/commercial/queries";

type Search = Promise<{ q?: string; rol?: string; activo?: string }>;

export default async function AdminUsers({ searchParams }: { searchParams: Search }) {
  const { staff } = await requireStaffPermission("admin.users");
  const sp = await searchParams;
  const { users, invitations } = await listStaffUsers(getDb(), { q: sp.q, role: sp.rol, active: sp.activo });
  return (
    <>
      <h1 className="text-2xl font-semibold">Usuarios, roles y permisos</h1>
      <Card title="Dar de alta vendedor o administrador">
        <ActionForm action={inviteStaffAction} submitLabel="Dar de alta">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Nombre">
              <Input name="fullName" required />
            </Field>
            <Field label="Email">
              <Input name="email" type="email" required />
            </Field>
            <Field label="Teléfono">
              <Input name="phone" type="tel" />
            </Field>
            <Field label="Rol">
              <Select name="role" defaultValue="seller">
                <option value="seller">Vendedor</option>
                <option value="admin">Administrador</option>
              </Select>
            </Field>
          </div>
          <p className="text-xs text-neutral-500">
            La persona entra a la app con ese email (Google o link por email) y su cuenta queda creada con el rol. Si ya tenía cuenta de personal, el rol se
            asigna en el acto.
          </p>
        </ActionForm>
        {invitations.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-medium">Invitaciones pendientes</h3>
            <ul className="divide-y divide-neutral-100 text-sm">
              {invitations.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {i.fullName} · {i.email} · {roleLabels[i.platformRole]} · {formatDayAr(i.createdAt)}
                  </span>
                  <ActionForm action={cancelInvitationAction} submitLabel="Cancelar" variant="secondary" className="inline">
                    <input type="hidden" name="invitationId" value={i.id} />
                  </ActionForm>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <FilterBar>
        <FilterField label="Buscar">
          <Input name="q" defaultValue={sp.q} placeholder="Nombre o email" />
        </FilterField>
        <FilterField label="Rol">
          <Select name="rol" defaultValue={sp.rol ?? ""}>
            <option value="">Todos</option>
            <option value="admin">Administrador</option>
            <option value="seller">Vendedor</option>
            <option value="none">Comercio (dueños y empleados)</option>
          </Select>
        </FilterField>
        <FilterField label="Estado">
          <Select name="activo" defaultValue={sp.activo ?? ""}>
            <option value="">Todos</option>
            <option value="1">Activos</option>
            <option value="0">Dados de baja</option>
          </Select>
        </FilterField>
      </FilterBar>

      <Card>
        <ul className="divide-y divide-neutral-100">
          {users.map((u) => {
            const effective = effectivePermissions(u.platformRole, u.permissions);
            const self = u.id === staff.staffUserId;
            return (
              <li key={u.id} className="space-y-2 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{u.fullName}</span>
                  <span className="text-neutral-500">{u.email}</span>
                  <Badge tone={u.platformRole === "admin" ? "amber" : "neutral"}>{roleLabels[u.platformRole]}</Badge>
                  {u.permissions && <Badge>permisos a medida</Badge>}
                  {!u.active && <Badge tone="red">Baja {formatDayAr(u.deactivatedAt)}</Badge>}
                  {u.platformRole !== "none" && (
                    <Link className="text-indigo-700 hover:underline" href={`/admin/vendedores/${u.id}`}>
                      Ficha
                    </Link>
                  )}
                  <Link className="text-indigo-700 hover:underline" href={`/admin/auditoria?usuario=${u.id}`}>
                    Actividad
                  </Link>
                </div>
                {u.merchants.length > 0 && <p className="text-xs text-neutral-500">Comercios: {u.merchants.join(", ")}</p>}
                {!self && (
                  <div className="grid gap-2 md:grid-cols-2">
                    <Details summary="Rol y permisos">
                      <ActionForm action={updateStaffUserAction} submitLabel="Guardar" variant="secondary">
                        <input type="hidden" name="staffUserId" value={u.id} />
                        <input type="hidden" name="fullName" value={u.fullName} />
                        <input type="hidden" name="phone" value={u.phone ?? ""} />
                        <input type="hidden" name="permissionsForm" value="1" />
                        <Field label="Rol">
                          <Select name="platformRole" defaultValue={u.platformRole}>
                            <option value="none">Comercio (sin acceso comercial)</option>
                            <option value="seller">Vendedor</option>
                            <option value="admin">Administrador</option>
                          </Select>
                        </Field>
                        <label className="flex items-center gap-2">
                          <input type="checkbox" name="customPermissions" defaultChecked={Boolean(u.permissions)} /> Usar permisos a medida (si no, los del rol)
                        </label>
                        <div className="grid gap-1 sm:grid-cols-2">
                          {allPermissions.map((p) => (
                            <label key={p} className="flex items-center gap-2 text-xs">
                              <input type="checkbox" name="permissions" value={p} defaultChecked={effective.includes(p)} /> {permissionLabels[p]}
                            </label>
                          ))}
                        </div>
                        <p className="text-xs text-neutral-500">
                          Por defecto, Vendedor: {roleDefaults.seller.map((p) => permissionLabels[p]).join(", ")}. Administrador: todos.
                        </p>
                      </ActionForm>
                    </Details>
                    <Details summary={u.active ? "Dar de baja" : "Reactivar"}>
                      {u.active ? (
                        <ActionForm action={deactivateStaffUserAction} submitLabel="Dar de baja" variant="danger">
                          <input type="hidden" name="staffUserId" value={u.id} />
                          <p className="text-xs text-neutral-600">Pierde el acceso en el acto (también a sus comercios). No se borra su historial.</p>
                          <Field label="Motivo">
                            <Input name="reason" required minLength={2} />
                          </Field>
                        </ActionForm>
                      ) : (
                        <ActionForm action={reactivateStaffUserAction} submitLabel="Reactivar" variant="secondary">
                          <input type="hidden" name="staffUserId" value={u.id} />
                        </ActionForm>
                      )}
                    </Details>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
