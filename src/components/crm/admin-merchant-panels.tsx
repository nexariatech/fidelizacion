import {
  activateMerchantAction,
  assignTitularAction,
  grantAccessAction,
  makeDefinitiveAction,
  revokeAssignmentAction,
  setCommercialStatusAction,
} from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Details } from "@/components/commercial";
import { Badge, Card, Field, Input, Select } from "@/components/ui";
import { assignmentKindLabels, commercialStatusLabels } from "@/lib/commercial-labels";
import { formatDayAr, moneyInputProps } from "@/lib/format";
import type { merchantDetail } from "@/server/services/commercial/queries";
import { AuditList } from "./audit-list";

type Detail = Awaited<ReturnType<typeof merchantDetail>>;
type Seller = { id: string; fullName: string };
type AuditEntries = Parameters<typeof AuditList>[0]["entries"];

export function AdminMerchantPanels({ detail, sellers, history }: { detail: Detail; sellers: Seller[]; history: AuditEntries }) {
  const m = detail.merchant;
  return (
    <>
      <Card title="Vendedores asignados">
        <div className="space-y-4">
          <ul className="divide-y divide-neutral-100 text-sm">
            {detail.assignments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                <Badge tone={a.current ? "green" : "neutral"}>{assignmentKindLabels[a.kind]}</Badge>
                <span className="font-medium">{a.sellerName}</span>
                {!a.sellerActive && <Badge tone="red">dado de baja</Badge>}
                <span className="text-neutral-500">
                  desde {formatDayAr(a.startsAt)}
                  {a.endsAt ? ` hasta ${formatDayAr(a.endsAt)}` : ""}
                  {a.reason ? ` · ${a.reason}` : ""}
                </span>
                {a.revokedAt && (
                  <span className="text-neutral-400">
                    · revocada {formatDayAr(a.revokedAt)}
                    {a.revokeReason ? ` (${a.revokeReason})` : ""}
                  </span>
                )}
                {!a.revokedAt && a.current && (
                  <div className="flex w-full flex-wrap gap-2">
                    {a.kind === "temporary" && (
                      <ActionForm action={makeDefinitiveAction} submitLabel="Hacer titular (definitiva)" variant="secondary" className="inline">
                        <input type="hidden" name="assignmentId" value={a.id} />
                      </ActionForm>
                    )}
                    {a.kind !== "titular" && (
                      <Details summary="Revocar">
                        <ActionForm action={revokeAssignmentAction} submitLabel="Revocar" variant="danger">
                          <input type="hidden" name="assignmentId" value={a.id} />
                          <Field label="Motivo">
                            <Input name="reason" required minLength={2} />
                          </Field>
                        </ActionForm>
                      </Details>
                    )}
                  </div>
                )}
              </li>
            ))}
            {detail.assignments.length === 0 && <li className="py-2 text-neutral-500">Nunca tuvo vendedor asignado.</li>}
          </ul>
          <div className="grid gap-3 md:grid-cols-2">
            <Details summary={detail.titular ? "Cambiar titular (definitivo)" : "Asignar titular"}>
              <ActionForm action={assignTitularAction} submitLabel="Guardar titular">
                <input type="hidden" name="merchantId" value={m.id} />
                <Field label="Vendedor">
                  <Select name="sellerId" defaultValue={detail.titular?.sellerId ?? ""}>
                    <option value="">Sin titular</option>
                    {sellers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Motivo">
                  <Input name="reason" required minLength={2} />
                </Field>
              </ActionForm>
            </Details>
            <Details summary="Reemplazo temporal o autorización">
              <ActionForm action={grantAccessAction} submitLabel="Otorgar acceso">
                <input type="hidden" name="merchantId" value={m.id} />
                <Field label="Tipo">
                  <Select name="kind" defaultValue="temporary">
                    <option value="temporary">Reemplazo temporal (vuelve al titular al vencer)</option>
                    <option value="authorized">Autorización explícita</option>
                  </Select>
                </Field>
                <Field label="Vendedor">
                  <Select name="sellerId" required>
                    {sellers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Desde" hint="Vacío = ahora">
                    <Input type="datetime-local" name="startsAt" />
                  </Field>
                  <Field label="Hasta" hint="Obligatorio en temporal">
                    <Input type="datetime-local" name="endsAt" />
                  </Field>
                </div>
                <Field label="Motivo">
                  <Input name="reason" required minLength={2} placeholder="Vacaciones del titular, licencia…" />
                </Field>
              </ActionForm>
            </Details>
          </div>
        </div>
      </Card>

      <Card title="Estado y activación">
        <div className="grid gap-3 md:grid-cols-2">
          <Details summary="Cambiar estado comercial">
            <ActionForm action={setCommercialStatusAction} submitLabel="Guardar estado">
              <input type="hidden" name="merchantId" value={m.id} />
              <Select name="status" defaultValue={m.commercialStatus}>
                {Object.entries(commercialStatusLabels).map(([v, { label }]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </Select>
              <Field label="Motivo">
                <Input name="reason" />
              </Field>
              <p className="text-xs text-neutral-500">Suspendido o dado de baja: el comercio deja de operar (no suma ni canjea). No se borra nada.</p>
            </ActionForm>
          </Details>
          {!detail.program && (
            <Details summary="Activar comercio (empezar a operar)" open={m.commercialStatus === "contracted"}>
              <ActionForm action={activateMerchantAction} submitLabel="Activar">
                <input type="hidden" name="merchantId" value={m.id} />
                <Field label="Email del dueño" hint="Debe haberse registrado como personal de comercio">
                  <Input name="ownerEmail" type="email" required defaultValue={m.contactEmail ?? ""} />
                </Field>
                <Field label="Primera sucursal">
                  <Input name="branchName" defaultValue="Casa central" required />
                </Field>
                <Field label="Nombre del programa">
                  <Input name="programName" defaultValue={`Puntos ${m.name}`} required />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Puntos">
                    <Input name="pointsPerUnit" type="number" min={1} defaultValue={1} required />
                  </Field>
                  <Field label="Por cada ($)">
                    <Input name="unitAmount" {...moneyInputProps} defaultValue="100" required />
                  </Field>
                </div>
                <Field label="Calcular sobre">
                  <Select name="accrualBase" defaultValue="total">
                    <option value="total">Importe total</option>
                    <option value="eligible">Importe elegible</option>
                  </Select>
                </Field>
              </ActionForm>
            </Details>
          )}
        </div>
      </Card>

      <Card title="Historial de cambios">
        <AuditList entries={history} />
      </Card>
    </>
  );
}
