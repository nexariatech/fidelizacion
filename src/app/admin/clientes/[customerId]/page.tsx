import Link from "next/link";
import { notFound } from "next/navigation";
import { setCustomerStatusAction, updateCustomerAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Table, Td } from "@/components/commercial";
import { AuditList } from "@/components/crm/audit-list";
import { Badge, Card, Field, Input } from "@/components/ui";
import { formatDateTimeAr, formatDayAr, movementLabels } from "@/lib/format";
import { formatDni } from "@/server/domain/dni";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { customerAdminDetail } from "@/server/services/commercial/queries";

export default async function AdminCustomer({ params }: { params: Promise<{ customerId: string }> }) {
  const { customerId } = await params;
  await requireStaffPermission("admin.customers");
  if (!/^[0-9a-f-]{36}$/.test(customerId)) notFound();
  const d = await customerAdminDetail(getDb(), customerId).catch((e) => {
    if (e instanceof DomainError) notFound();
    throw e;
  });
  const c = d.customer;
  const blocked = c.status === "blocked";
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{c.fullName}</h1>
          <p className="text-sm text-neutral-500">
            DNI {c.dni ? formatDni(c.dni) : "—"} · alta {formatDayAr(c.createdAt)} · {c.authUserId ? "con cuenta online" : "alta en caja, sin cuenta online"}
          </p>
        </div>
        {blocked ? <Badge tone="red">Bloqueado</Badge> : <Badge tone="green">Activo</Badge>}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={`Comercios vinculados (${d.memberships.length})`}>
          <Table head={["Comercio", "Saldo", "Desde"]} empty="No está vinculado a ningún comercio.">
            {d.memberships.map((m) => (
              <tr key={m.id}>
                <Td>
                  <Link className="text-indigo-700 hover:underline" href={`/admin/comercios/${m.merchantId}`}>
                    {m.merchantName}
                  </Link>
                </Td>
                <Td className="tabular-nums">{m.balance} pts</Td>
                <Td>{formatDayAr(m.createdAt)}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-neutral-500">Los puntos de cada comercio están separados: no se suman entre comercios.</p>
        </Card>
        <Card title="Datos">
          <ActionForm action={updateCustomerAction} submitLabel="Guardar" variant="secondary">
            <input type="hidden" name="customerId" value={c.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nombre">
                <Input name="fullName" defaultValue={c.fullName} required />
              </Field>
              <Field label="DNI">
                <Input name="dni" defaultValue={c.dni ?? ""} required inputMode="numeric" />
              </Field>
              <Field label="Email">
                <Input name="email" type="email" defaultValue={c.email ?? ""} />
              </Field>
              <Field label="Teléfono">
                <Input name="phone" defaultValue={c.phone ?? ""} />
              </Field>
            </div>
          </ActionForm>
          <div className="mt-6 border-t border-neutral-100 pt-4">
            <ActionForm action={setCustomerStatusAction} submitLabel={blocked ? "Desbloquear" : "Bloquear cuenta"} variant={blocked ? "secondary" : "danger"}>
              <input type="hidden" name="customerId" value={c.id} />
              <input type="hidden" name="status" value={blocked ? "active" : "blocked"} />
              <p className="text-sm text-neutral-600">
                {blocked ? "Vuelve a sumar y canjear puntos." : "Bloqueado no suma ni canjea en ningún comercio. Sus puntos y su historial se conservan."}
              </p>
              <Field label="Motivo">
                <Input name="reason" required minLength={2} />
              </Field>
            </ActionForm>
          </div>
        </Card>
      </div>
      <Card title="Actividad reciente">
        <Table head={["Fecha", "Comercio", "Movimiento", "Puntos", "Saldo"]} empty="Sin movimientos.">
          {d.movements.map((m) => (
            <tr key={m.id}>
              <Td>{formatDateTimeAr(m.createdAt)}</Td>
              <Td>{m.merchantName}</Td>
              <Td>{movementLabels[m.type] ?? m.type}</Td>
              <Td className={`tabular-nums ${m.points > 0 ? "text-green-700" : "text-red-700"}`}>{m.points > 0 ? `+${m.points}` : m.points}</Td>
              <Td className="tabular-nums">{m.balanceAfter}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Historial administrativo">
        <AuditList entries={d.history} />
      </Card>
    </>
  );
}
