import Link from "next/link";
import {
  createContractAction,
  linkQrCodeAction,
  reportIncidentAction,
  resolveIncidentAction,
  setCommercialStatusAction,
  unlinkQrCodeAction,
} from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { CommercialStatus, ContractStatus, Details, Textarea, VisitResult, VisitStatus } from "@/components/commercial";
import { MerchantMap } from "@/components/merchant-map";
import { Badge, Card, Empty, Field, Input, Select } from "@/components/ui";
import { assignmentKindLabels, visitPurposeLabels } from "@/lib/commercial-labels";
import { formatDateTimeAr, formatDayAr, formatMoney, formatWhen, moneyInputProps } from "@/lib/format";
import { todayAr } from "@/server/services/commercial/period";
import type { merchantDetail } from "@/server/services/commercial/queries";
import { MerchantForm } from "./merchant-form";
import { VisitFileUpload } from "./visit-file-upload";
import { CancelVisitForm, EditVisitForm, RecordVisitForm, RescheduleVisitForm, ScheduleVisitForm } from "./visit-forms";

type Detail = Awaited<ReturnType<typeof merchantDetail>>;
type Seller = { id: string; fullName: string };
type Plan = { id: string; name: string; monthlyPriceCents: number; extraBranchPriceCents: number };

// Ficha del comercio para vendedor y admin. Lo que cada uno puede hacer lo
// deciden los servicios; acá solo se ocultan los formularios que no aplican.
export function MerchantFile({
  detail,
  viewerId,
  canEdit,
  canVisit,
  canContract,
  canReport,
  isAdmin,
  plans,
  sellers,
  zones,
  adminPanels,
  storageEnabled,
  qrCodes,
}: {
  detail: Detail;
  viewerId: string;
  canEdit: boolean;
  canVisit: boolean;
  canContract: boolean;
  canReport: boolean;
  isAdmin: boolean;
  plans: Plan[];
  sellers?: Seller[];
  zones?: { id: string; name: string }[];
  adminPanels?: React.ReactNode;
  storageEnabled: boolean;
  qrCodes: { id: string; code: string }[];
}) {
  const m = detail.merchant;
  const visitOnly = detail.access === "visit";
  const pendingVisits = detail.visits.filter((v) => v.status === "scheduled");
  const pastVisits = detail.visits.filter((v) => v.status !== "scheduled");
  const currentTemps = detail.assignments.filter((a) => a.kind !== "titular" && a.current);
  const today = todayAr();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{m.name}</h1>
          <p className="text-sm text-neutral-600">
            {[m.category, m.address, m.city].filter(Boolean).join(" · ") || "Sin dirección cargada"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CommercialStatus value={m.commercialStatus} />
          {detail.access !== "admin" && <Badge>{assignmentKindLabels[detail.access]}</Badge>}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Contacto">
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-neutral-500">Responsable</dt>
              <dd>{m.contactName ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">Teléfono</dt>
              <dd>
                {m.contactPhone ? (
                  <span className="flex flex-wrap gap-3">
                    <a className="text-brand-700 hover:underline" href={`tel:${m.contactPhone}`}>
                      {m.contactPhone}
                    </a>
                    <a className="text-green-700 hover:underline" target="_blank" rel="noreferrer" href={`https://wa.me/${m.contactPhone.replace(/\D/g, "")}`}>
                      WhatsApp
                    </a>
                  </span>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">Email</dt>
              <dd>{m.contactEmail ? <a className="text-brand-700 hover:underline" href={`mailto:${m.contactEmail}`}>{m.contactEmail}</a> : "—"}</dd>
            </div>
            {m.legalName && (
              <div>
                <dt className="text-neutral-500">Razón social</dt>
                <dd>{m.legalName}</dd>
              </div>
            )}
            {m.taxId && (
              <div>
                <dt className="text-neutral-500">CUIT</dt>
                <dd>{m.taxId}</dd>
              </div>
            )}
            {m.notes && (
              <div>
                <dt className="text-neutral-500">Observaciones</dt>
                <dd className="whitespace-pre-line">{m.notes}</dd>
              </div>
            )}
          </dl>
        </Card>
        <Card title="Responsables">
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-neutral-500">Vendedor titular</dt>
              <dd>
                {detail.titular ? (
                  <>
                    {detail.titular.sellerName} {!detail.titular.sellerActive && <Badge tone="red">dado de baja</Badge>}
                  </>
                ) : (
                  <Badge tone="amber">Sin titular</Badge>
                )}
              </dd>
            </div>
            {currentTemps.map((a) => (
              <div key={a.id}>
                <dt className="text-neutral-500">{assignmentKindLabels[a.kind]}</dt>
                <dd>
                  {a.sellerName}
                  {a.endsAt && <span className="text-neutral-500"> · hasta {formatDayAr(a.endsAt)}</span>}
                </dd>
              </div>
            ))}
            <div>
              <dt className="text-neutral-500">Zona</dt>
              <dd>{detail.zoneName ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">Clientes asociados</dt>
              <dd>
                {detail.customerCount}
                {isAdmin && detail.customerCount > 0 && (
                  <Link className="ml-2 text-brand-700 hover:underline" href={`/admin/clientes?comercio=${m.id}`}>
                    Ver
                  </Link>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">Programa de puntos</dt>
              <dd>{detail.program ? `${detail.program.name} · ${detail.branches.length} sucursal(es)` : "Todavía no opera"}</dd>
            </div>
          </dl>
        </Card>
        <Card title="Ubicación">
          {m.lat != null && m.lng != null ? (
            <div className="space-y-2">
              <MerchantMap height={180} markers={[{ id: m.id, name: m.name, lat: m.lat, lng: m.lng }]} />
              <a className="text-sm text-brand-700 hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lng}`}>
                Cómo llegar
              </a>
            </div>
          ) : m.address ? (
            <a
              className="text-sm text-brand-700 hover:underline"
              target="_blank"
              rel="noreferrer"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([m.address, m.city].filter(Boolean).join(", "))}`}
            >
              Buscar la dirección en Google Maps
            </a>
          ) : (
            <Empty>Sin ubicación.</Empty>
          )}
        </Card>
      </div>

      <Card title={`Visitas pendientes (${pendingVisits.length})`}>
        {pendingVisits.length === 0 ? (
          <Empty>No hay visitas programadas.</Empty>
        ) : (
          <ul className="space-y-4">
            {pendingVisits.map((v) => {
              const mine = v.sellerId === viewerId;
              const canAct = canVisit && (mine || isAdmin);
              return (
                <li key={v.id} className="rounded-lg border border-neutral-200 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">
                      {formatWhen(v.scheduledFor)} · {visitPurposeLabels[v.purpose]}
                    </p>
                    <span className="text-sm text-neutral-500">{v.sellerName}</span>
                  </div>
                  {v.plannedNotes && <p className="mt-1 text-sm text-neutral-600">{v.plannedNotes}</p>}
                  {v.scheduledFor && v.scheduledFor < new Date() && <Badge tone="red">Vencida</Badge>}
                  {canAct && (
                    <div className="mt-3 space-y-2">
                      <Details summary="Registrar resultado" open={mine && v.scheduledFor !== null && v.scheduledFor < new Date(Date.now() + 3 * 3_600_000)}>
                        <RecordVisitForm merchantId={m.id} visitId={v.id} purpose={v.purpose} />
                      </Details>
                      <Details summary="Reprogramar">
                        <RescheduleVisitForm visitId={v.id} current={v.scheduledFor} sellers={isAdmin ? sellers : undefined} />
                      </Details>
                      <Details summary="Cancelar">
                        <CancelVisitForm visitId={v.id} />
                      </Details>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {(canVisit || canContract || canReport || canEdit) && (
        <Card title="Acciones">
          <div className="space-y-3">
            {canVisit && !visitOnly && (
              <Details summary="Registrar una visita sin programar">
                <RecordVisitForm merchantId={m.id} />
              </Details>
            )}
            {canVisit && !visitOnly && (
              <Details summary="Programar una visita">
                <ScheduleVisitForm merchantId={m.id} sellers={isAdmin ? sellers : undefined} defaultSellerId={isAdmin ? detail.titular?.sellerId : undefined} />
              </Details>
            )}
            {canContract && !visitOnly && (
              <Details summary="Cargar contratación">
                {plans.length === 0 ? (
                  <Empty>Todavía no hay planes cargados. El administrador los crea en Admin → Contrataciones.</Empty>
                ) : (
                  <ActionForm action={createContractAction} submitLabel="Cargar contratación">
                    <input type="hidden" name="merchantId" value={m.id} />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Plan">
                        <Select name="planId" required>
                          {plans.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} · {formatMoney(p.monthlyPriceCents)}/mes
                              {p.extraBranchPriceCents > 0 ? ` + ${formatMoney(p.extraBranchPriceCents)} por sucursal extra` : ""}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Fecha de contratación">
                        <Input type="date" name="signedAt" required defaultValue={today} max={today} />
                      </Field>
                      <Field label="Sucursales">
                        <Input type="number" name="branchCount" min={1} defaultValue={1} required />
                      </Field>
                      {isAdmin && sellers && (
                        <Field label="Vendedor responsable">
                          <Select name="sellerId" defaultValue={detail.titular?.sellerId ?? ""}>
                            <option value="">Yo</option>
                            {sellers.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.fullName}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      )}
                      {isAdmin && (
                        <Field label="Precio mensual especial ($)" hint="Vacío = precio del plan">
                          <Input name="monthlyPrice" {...moneyInputProps} />
                        </Field>
                      )}
                    </div>
                    <Field label="Condiciones comerciales">
                      <Textarea name="conditions" rows={2} placeholder="Descuentos, meses gratis, forma de pago…" />
                    </Field>
                    <Field label="Observaciones">
                      <Textarea name="notes" rows={2} />
                    </Field>
                  </ActionForm>
                )}
              </Details>
            )}
            {canReport && (
              <Details summary="Reportar un inconveniente">
                <ActionForm action={reportIncidentAction} submitLabel="Reportar">
                  <input type="hidden" name="merchantId" value={m.id} />
                  <Field label="Qué pasa">
                    <Textarea name="description" rows={3} required minLength={5} />
                  </Field>
                </ActionForm>
              </Details>
            )}
            {canEdit && !isAdmin && ["potential", "negotiating"].includes(m.commercialStatus) && (
              <Details summary="Cambiar estado">
                <ActionForm action={setCommercialStatusAction} submitLabel="Guardar estado" variant="secondary">
                  <input type="hidden" name="merchantId" value={m.id} />
                  <Select name="status" defaultValue={m.commercialStatus}>
                    <option value="potential">Potencial</option>
                    <option value="negotiating">En negociación</option>
                  </Select>
                </ActionForm>
              </Details>
            )}
            {canEdit && (
              <Details summary="Editar datos del comercio">
                <MerchantForm merchant={m} isAdmin={isAdmin} zones={zones} />
              </Details>
            )}
          </div>
        </Card>
      )}

      {canEdit && (
        <Card title="Carteles QR">
          <div className="space-y-4">
            {qrCodes.length === 0 ? (
              <Empty>Sin carteles vinculados.</Empty>
            ) : (
              <ul className="divide-y divide-neutral-100 text-sm">
                {qrCodes.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <code>{q.code}</code>
                    <ActionForm action={unlinkQrCodeAction} submitLabel="Desvincular" variant="secondary" className="flex items-center gap-2">
                      <input type="hidden" name="qrId" value={q.id} />
                      <input type="hidden" name="merchantId" value={m.id} />
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
            <ActionForm action={linkQrCodeAction} submitLabel="Vincular" variant="secondary">
              <input type="hidden" name="merchantId" value={m.id} />
              <Field label="Código del cartel" hint="Está impreso debajo del QR">
                <Input name="code" required autoCapitalize="characters" />
              </Field>
            </ActionForm>
          </div>
        </Card>
      )}

      {adminPanels}

      <Card title={`Historial de visitas (${pastVisits.length})`}>
        {pastVisits.length === 0 ? (
          <Empty>Todavía no hay visitas registradas.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {pastVisits.map((v) => (
              <li key={v.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{formatDateTimeAr(v.doneAt ?? v.scheduledFor)}</span>
                  <span className="text-neutral-500">{visitPurposeLabels[v.purpose]}</span>
                  {v.status === "done" ? <VisitResult value={v.result} /> : <VisitStatus value={v.status} />}
                  <span className="text-neutral-500">· {v.sellerName}</span>
                </div>
                {v.notes && <p className="whitespace-pre-line text-neutral-700">{v.notes}</p>}
                {v.attachments.length > 0 && (
                  <ul className="flex flex-wrap gap-2">
                    {v.attachments.map((a) => (
                      <li key={a.id}>
                        <a href={`/archivos/visitas/${a.id}`} target="_blank" className="rounded bg-neutral-100 px-2 py-1 text-xs text-brand-700 hover:underline">
                          {a.mimeType.startsWith("image/") ? "📷" : "📄"} {a.fileName}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                {v.status === "done" && (v.sellerId === viewerId || isAdmin) && canVisit && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {storageEnabled && (
                      <Details summary="Adjuntar fotos o documentos">
                        <VisitFileUpload visitId={v.id} />
                      </Details>
                    )}
                    <Details summary="Corregir">
                      <EditVisitForm visitId={v.id} result={v.result} notes={v.notes} />
                    </Details>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Contrataciones">
        {detail.contracts.length === 0 ? (
          <Empty>Sin contrataciones.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {detail.contracts.map((c) => (
              <li key={c.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.planName}</span>
                  <ContractStatus value={c.status} />
                  <span className="text-neutral-500">
                    {formatMoney(c.monthlyPriceCents)}/mes · {c.branchCount} suc. · firmada {formatDayAr(c.signedAt)} · {c.sellerName}
                  </span>
                </div>
                {c.activatedAt && <p className="text-neutral-500">Activada el {formatDayAr(c.activatedAt)}</p>}
                {c.conditions && <p className="whitespace-pre-line">{c.conditions}</p>}
                {c.endReason && <p className="text-red-700">{c.endReason}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Inconvenientes">
        {detail.incidents.length === 0 ? (
          <Empty>Sin inconvenientes reportados.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-100 text-sm">
            {detail.incidents.map((i) => (
              <li key={i.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={i.status === "open" ? "amber" : "green"}>{i.status === "open" ? "Abierto" : "Resuelto"}</Badge>
                  <span className="text-neutral-500">
                    {formatDateTimeAr(i.createdAt)} · {i.reportedByName}
                  </span>
                </div>
                <p className="whitespace-pre-line">{i.description}</p>
                {i.resolution && <p className="text-green-800">Resolución: {i.resolution}</p>}
                {i.status === "open" && canReport && !visitOnly && (
                  <Details summary="Marcar resuelto">
                    <ActionForm action={resolveIncidentAction} submitLabel="Resolver" variant="secondary">
                      <input type="hidden" name="incidentId" value={i.id} />
                      <Field label="Cómo se resolvió">
                        <Textarea name="resolution" rows={2} required minLength={2} />
                      </Field>
                    </ActionForm>
                  </Details>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
