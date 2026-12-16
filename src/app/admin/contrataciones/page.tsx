import Link from "next/link";
import { savePlanAction, terminateContractAction, updateContractAction, validateContractAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { ContractStatus, Details, FilterField, Stat, Table, Td, Textarea } from "@/components/commercial";
import { PeriodFilters, isUuid, queryString } from "@/components/crm/admin-filters";
import { AuditList } from "@/components/crm/audit-list";
import { Badge, Card, Field, Input, Select } from "@/components/ui";
import { contractStatusLabels } from "@/lib/commercial-labels";
import { formatDayAr, formatMoney, moneyInput, moneyInputProps } from "@/lib/format";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { parsePeriod } from "@/server/services/commercial/period";
import { assignableSellers, auditFor, contractStats, listContracts, listPlans } from "@/server/services/commercial/queries";

type Search = Promise<{ desde?: string; hasta?: string; vendedor?: string; estado?: string; comercio?: string }>;

export default async function AdminContracts({ searchParams }: { searchParams: Search }) {
  await requireStaffPermission("admin.contracts");
  const sp = await searchParams;
  const db = getDb();
  const period = sp.desde || sp.hasta ? parsePeriod(sp.desde, sp.hasta) : undefined;
  const [rows, sellers, plans, history] = await Promise.all([
    listContracts(db, {
      period,
      sellerId: isUuid(sp.vendedor) ? sp.vendedor : undefined,
      merchantId: isUuid(sp.comercio) ? sp.comercio : undefined,
      status: sp.estado,
    }),
    assignableSellers(db),
    listPlans(db),
    auditFor(db, { entityType: "contract" }, 2000),
  ]);
  const stats = contractStats(rows);
  return (
    <>
      <h1 className="text-2xl font-semibold">Contrataciones</h1>
      <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="En el filtro" value={stats.total} />
        <Stat label="Comercios" value={stats.merchants} />
        <Stat label="Pendientes" value={stats.pending} href="/admin/contrataciones?estado=pending_validation" />
        <Stat label="Activas" value={stats.active} />
        <Stat label="Dadas de baja" value={stats.terminated} />
      </div>
      <PeriodFilters sp={sp} sellers={sellers} exportHref={`/admin/exportar/contrataciones${queryString(sp)}`}>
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
      </PeriodFilters>
      <Card>
        <ul className="divide-y divide-neutral-100">
          {rows.length === 0 && <li className="py-3 text-sm text-neutral-500">Sin contrataciones.</li>}
          {rows.map((c) => {
            const changes = history.filter((h) => h.entityId === c.id);
            return (
              <li key={c.id} className="space-y-2 py-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Link className="font-medium text-brand-700 hover:underline" href={`/admin/comercios/${c.merchantId}`}>
                    {c.merchantName}
                  </Link>
                  <ContractStatus value={c.status} />
                  <span className="text-neutral-600">
                    {c.planName} · {formatMoney(c.monthlyPriceCents)}/mes · {c.branchCount} suc.
                  </span>
                </div>
                <p className="text-neutral-500">
                  Vendedor: {c.sellerName} · firmada {formatDayAr(c.signedAt)}
                  {c.validatedAt ? ` · validada ${formatDayAr(c.validatedAt)}` : ""}
                  {c.activatedAt ? ` · activada ${formatDayAr(c.activatedAt)}` : c.status === "active" ? " · falta activar el comercio" : ""}
                  {c.endedAt ? ` · baja ${formatDayAr(c.endedAt)}` : ""}
                </p>
                {c.conditions && <p className="whitespace-pre-line">Condiciones: {c.conditions}</p>}
                {c.endReason && <p className="text-red-700">{c.endReason}</p>}
                <div className="grid gap-2 md:grid-cols-3">
                  {c.status === "pending_validation" && (
                    <Details summary="Validar o rechazar" open>
                      <ActionForm action={validateContractAction} submitLabel="Confirmar">
                        <input type="hidden" name="contractId" value={c.id} />
                        <Select name="decision" defaultValue="approve">
                          <option value="approve">Validar</option>
                          <option value="reject">Rechazar</option>
                        </Select>
                        <Field label="Motivo (obligatorio si se rechaza)">
                          <Input name="reason" />
                        </Field>
                      </ActionForm>
                    </Details>
                  )}
                  {c.status === "active" && (
                    <Details summary="Dar de baja">
                      <ActionForm action={terminateContractAction} submitLabel="Dar de baja" variant="danger">
                        <input type="hidden" name="contractId" value={c.id} />
                        <Field label="Motivo">
                          <Input name="reason" required minLength={2} />
                        </Field>
                      </ActionForm>
                    </Details>
                  )}
                  <Details summary="Modificar condiciones">
                    <ActionForm action={updateContractAction} submitLabel="Guardar cambios" variant="secondary">
                      <input type="hidden" name="contractId" value={c.id} />
                      <Field label="Plan">
                        <Select name="planId" defaultValue={c.planId}>
                          {plans.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Precio/mes ($)">
                          <Input name="monthlyPrice" defaultValue={moneyInput(c.monthlyPriceCents)} required />
                        </Field>
                        <Field label="Sucursales">
                          <Input type="number" name="branchCount" min={1} defaultValue={c.branchCount} />
                        </Field>
                      </div>
                      <Field label="Vendedor responsable">
                        <Select name="sellerId" defaultValue={c.sellerId}>
                          {!sellers.some((s) => s.id === c.sellerId) && <option value={c.sellerId}>{c.sellerName}</option>}
                          {sellers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.fullName}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Condiciones">
                        <Textarea name="conditions" rows={2} defaultValue={c.conditions ?? ""} />
                      </Field>
                      <Field label="Observaciones">
                        <Textarea name="notes" rows={2} defaultValue={c.notes ?? ""} />
                      </Field>
                    </ActionForm>
                  </Details>
                  {changes.length > 0 && (
                    <Details summary={`Historial (${changes.length})`}>
                      <AuditList entries={changes} />
                    </Details>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card title="Planes y servicios">
        <p className="mb-3 text-sm text-neutral-600">El precio de cada contratación se copia al cargarla: cambiar un plan no modifica contrataciones existentes.</p>
        <Table head={["Plan", "Precio/mes", "Sucursal extra", "Estado", ""]} empty="Todavía no hay planes. Sin plan, los vendedores no pueden cargar contrataciones.">
          {plans.map((p) => (
            <tr key={p.id}>
              <Td>
                <span className="font-medium">{p.name}</span>
                {p.description && <span className="block text-xs text-neutral-500">{p.description}</span>}
              </Td>
              <Td className="tabular-nums">{formatMoney(p.monthlyPriceCents)}</Td>
              <Td className="tabular-nums">{formatMoney(p.extraBranchPriceCents)}</Td>
              <Td>{p.active ? <Badge tone="green">Activo</Badge> : <Badge>Inactivo</Badge>}</Td>
              <Td>
                <Details summary="Editar">
                  <ActionForm action={savePlanAction} submitLabel="Guardar" variant="secondary">
                    <input type="hidden" name="planId" value={p.id} />
                    <Field label="Nombre">
                      <Input name="name" defaultValue={p.name} required />
                    </Field>
                    <Field label="Descripción">
                      <Input name="description" defaultValue={p.description ?? ""} />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Precio/mes ($)">
                        <Input name="monthlyPrice" defaultValue={moneyInput(p.monthlyPriceCents)} required />
                      </Field>
                      <Field label="Sucursal extra ($)">
                        <Input name="extraBranchPrice" defaultValue={moneyInput(p.extraBranchPriceCents)} />
                      </Field>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="active" defaultChecked={p.active} /> Disponible para nuevas contrataciones
                    </label>
                  </ActionForm>
                </Details>
              </Td>
            </tr>
          ))}
        </Table>
        <div className="mt-4">
          <Details summary="Nuevo plan">
            <ActionForm action={savePlanAction} submitLabel="Crear plan">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nombre">
                  <Input name="name" required placeholder="Plan comercio" />
                </Field>
                <Field label="Descripción">
                  <Input name="description" />
                </Field>
                <Field label="Precio por mes ($)">
                  <Input name="monthlyPrice" {...moneyInputProps} required />
                </Field>
                <Field label="Por sucursal adicional ($)">
                  <Input name="extraBranchPrice" {...moneyInputProps} defaultValue="0" />
                </Field>
              </div>
            </ActionForm>
          </Details>
        </div>
      </Card>
    </>
  );
}
