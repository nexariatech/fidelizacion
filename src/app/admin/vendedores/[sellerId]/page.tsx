import Link from "next/link";
import { notFound } from "next/navigation";
import {
  deactivateStaffUserAction,
  deleteGoalAction,
  reactivateStaffUserAction,
  reassignPortfolioAction,
  saveGoalAction,
  setSellerZonesAction,
  updateStaffUserAction,
} from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Bar, CommercialStatus, ContractStatus, Details, Table, Td, VisitResult, VisitStatus } from "@/components/commercial";
import { AuditList } from "@/components/crm/audit-list";
import { Badge, Card, Empty, Field, Input, Select } from "@/components/ui";
import { assignmentKindLabels, visitPurposeLabels } from "@/lib/commercial-labels";
import { formatDateTimeAr, formatDayAr, formatMoney } from "@/lib/format";
import { hasPermission } from "@/server/auth/context";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { addDays, todayAr } from "@/server/services/commercial/period";
import { assignableSellers, auditFor, listZones, sellerDetail } from "@/server/services/commercial/queries";

export default async function AdminSellerPage({ params }: { params: Promise<{ sellerId: string }> }) {
  const { sellerId } = await params;
  const { staff } = await requireStaffPermission("admin.sellers");
  if (!/^[0-9a-f-]{36}$/.test(sellerId)) notFound();
  const db = getDb();
  const d = await sellerDetail(db, sellerId).catch((e) => {
    if (e instanceof DomainError) notFound();
    throw e;
  });
  const [zones, sellers, activity] = await Promise.all([
    listZones(db),
    assignableSellers(db),
    hasPermission(staff, "admin.audit") ? auditFor(db, { actorId: sellerId }, 100) : Promise.resolve([]),
  ]);
  const others = sellers.filter((s) => s.id !== sellerId);
  const s = d.seller;
  const current = d.assignments.filter((a) => a.current);
  const today = todayAr();
  const monthStart = `${today.slice(0, 8)}01`;
  const monthEnd = addDays(`${addDays(monthStart, 32).slice(0, 8)}01`, -1);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{s.fullName}</h1>
          <p className="text-sm text-neutral-500">
            {s.email}
            {s.phone ? ` · ${s.phone}` : ""}
          </p>
        </div>
        {s.active ? <Badge tone="green">Activo</Badge> : <Badge tone="red">Dado de baja el {formatDayAr(s.deactivatedAt)}</Badge>}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Datos y zonas">
          <div className="space-y-3">
            <ActionForm action={updateStaffUserAction} submitLabel="Guardar datos" variant="secondary">
              <input type="hidden" name="staffUserId" value={s.id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nombre">
                  <Input name="fullName" defaultValue={s.fullName} required />
                </Field>
                <Field label="Teléfono">
                  <Input name="phone" defaultValue={s.phone ?? ""} />
                </Field>
              </div>
            </ActionForm>
            <ActionForm action={setSellerZonesAction} submitLabel="Guardar zonas" variant="secondary">
              <input type="hidden" name="sellerId" value={s.id} />
              {zones.length === 0 ? (
                <Empty>No hay zonas. Crealas en la sección Zonas.</Empty>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {zones.map((z) => (
                    <label key={z.id} className="flex items-center gap-1 text-sm">
                      <input type="checkbox" name="zoneIds" value={z.id} defaultChecked={d.zoneIds.includes(z.id)} /> {z.name}
                    </label>
                  ))}
                </div>
              )}
            </ActionForm>
          </div>
        </Card>
        <Card title="Objetivos comerciales">
          {d.goals.length === 0 ? (
            <Empty>Sin objetivos.</Empty>
          ) : (
            <ul className="space-y-3 text-sm">
              {d.goals.map((g) => (
                <li key={g.id} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">
                      {formatDayAr(g.periodStart)} al {formatDayAr(g.periodEnd)}
                    </span>
                    <ActionForm action={deleteGoalAction} submitLabel="Eliminar" variant="secondary" className="inline">
                      <input type="hidden" name="goalId" value={g.id} />
                    </ActionForm>
                  </div>
                  {g.targetContracts > 0 && <Bar value={g.doneContracts} max={g.targetContracts} label={`${g.doneContracts}/${g.targetContracts} contr.`} />}
                  {g.targetVisits > 0 && <Bar value={g.doneVisits} max={g.targetVisits} label={`${g.doneVisits}/${g.targetVisits} vis.`} />}
                </li>
              ))}
            </ul>
          )}
          {s.active && (
            <div className="mt-4">
              <Details summary="Cargar objetivo">
                <ActionForm action={saveGoalAction} submitLabel="Guardar objetivo">
                  <input type="hidden" name="sellerId" value={s.id} />
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Desde">
                      <Input type="date" name="periodStart" defaultValue={monthStart} required />
                    </Field>
                    <Field label="Hasta">
                      <Input type="date" name="periodEnd" defaultValue={monthEnd} required />
                    </Field>
                    <Field label="Contrataciones">
                      <Input type="number" name="targetContracts" min={0} defaultValue={0} />
                    </Field>
                    <Field label="Visitas">
                      <Input type="number" name="targetVisits" min={0} defaultValue={0} />
                    </Field>
                  </div>
                </ActionForm>
              </Details>
            </div>
          )}
        </Card>
      </div>

      <Card title={`Cartera vigente (${current.length})`}>
        <Table head={["Comercio", "Estado", "Tipo", "Vence"]} empty="Sin comercios asignados.">
          {current.map((a) => (
            <tr key={a.id}>
              <Td>
                <Link className="text-indigo-700 hover:underline" href={`/admin/comercios/${a.merchantId}`}>
                  {a.merchantName}
                </Link>
              </Td>
              <Td>
                <CommercialStatus value={a.commercialStatus} />
              </Td>
              <Td>{assignmentKindLabels[a.kind]}</Td>
              <Td>{a.endsAt ? formatDayAr(a.endsAt) : "—"}</Td>
            </tr>
          ))}
        </Table>
        {s.active && current.some((a) => a.kind === "titular") && (
          <div className="mt-4">
            <Details summary="Reasignar toda su cartera a otro vendedor">
              <ActionForm action={reassignPortfolioAction} submitLabel="Reasignar cartera">
                <input type="hidden" name="fromSellerId" value={s.id} />
                <Field label="Nuevo titular">
                  <Select name="toSellerId" required>
                    {others.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.fullName}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Motivo">
                  <Input name="reason" required minLength={2} />
                </Field>
              </ActionForm>
            </Details>
          </div>
        )}
      </Card>

      <Card title="Historial de visitas">
        <Table head={["Fecha", "Comercio", "Motivo", "Estado / resultado"]} empty="Sin visitas.">
          {d.visits.map((v) => (
            <tr key={v.id}>
              <Td>{formatDateTimeAr(v.doneAt ?? v.scheduledFor)}</Td>
              <Td>
                <Link className="text-indigo-700 hover:underline" href={`/admin/comercios/${v.merchantId}`}>
                  {v.merchantName}
                </Link>
              </Td>
              <Td>{visitPurposeLabels[v.purpose]}</Td>
              <Td>{v.status === "done" ? <VisitResult value={v.result} /> : <VisitStatus value={v.status} />}</Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Contrataciones">
        <Table head={["Comercio", "Plan", "Estado", "Firmada", "Precio/mes"]} empty="Sin contrataciones.">
          {d.contracts.map((c) => (
            <tr key={c.id}>
              <Td>{c.merchantName}</Td>
              <Td>{c.planName}</Td>
              <Td>
                <ContractStatus value={c.status} />
              </Td>
              <Td>{formatDayAr(c.signedAt)}</Td>
              <Td className="tabular-nums">{formatMoney(c.monthlyPriceCents)}</Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Historial de asignaciones">
        <ul className="divide-y divide-neutral-100 text-sm">
          {d.assignments.map((a) => (
            <li key={a.id} className="py-2">
              <span className="font-medium">{a.merchantName}</span> · {assignmentKindLabels[a.kind]} · {formatDayAr(a.startsAt)}
              {a.endsAt ? ` → ${formatDayAr(a.endsAt)}` : ""}
              {a.revokedAt && <span className="text-neutral-500"> · revocada {formatDayAr(a.revokedAt)} ({a.revokeReason})</span>}
            </li>
          ))}
          {d.assignments.length === 0 && <li className="py-2 text-neutral-500">Sin asignaciones.</li>}
        </ul>
      </Card>

      {activity.length > 0 && (
        <Card title="Operaciones realizadas">
          <AuditList entries={activity} showMerchant />
        </Card>
      )}

      <Card title={s.active ? "Dar de baja" : "Reactivar"}>
        {s.active ? (
          s.id === staff.staffUserId ? (
            <Empty>No podés darte de baja a vos mismo.</Empty>
          ) : (
            <ActionForm action={deactivateStaffUserAction} submitLabel="Dar de baja" variant="danger">
              <input type="hidden" name="staffUserId" value={s.id} />
              <p className="text-sm text-neutral-600">
                Pierde el acceso en el acto y se revocan sus asignaciones. Su historial de visitas, contrataciones y operaciones se conserva.
              </p>
              <Field label="Pasar su cartera y visitas pendientes a">
                <Select name="reassignToSellerId" defaultValue="">
                  <option value="">Nadie (quedan sin titular)</option>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.fullName}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Motivo">
                <Input name="reason" required minLength={2} />
              </Field>
            </ActionForm>
          )
        ) : (
          <ActionForm action={reactivateStaffUserAction} submitLabel="Reactivar" variant="secondary">
            <input type="hidden" name="staffUserId" value={s.id} />
            <p className="text-sm text-neutral-600">Vuelve a entrar, sin cartera: asignale comercios de nuevo.</p>
          </ActionForm>
        )}
      </Card>
    </>
  );
}
