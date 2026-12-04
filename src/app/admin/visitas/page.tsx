import Link from "next/link";
import { scheduleVisitAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Details, FilterField, Table, Td, Textarea, VisitResult, VisitStatus } from "@/components/commercial";
import { PeriodFilters, isUuid, queryString } from "@/components/crm/admin-filters";
import { Card, Field, Input, Select } from "@/components/ui";
import { visitPurposeLabels, visitResultLabels } from "@/lib/commercial-labels";
import { formatDateTimeAr, toLocalInput } from "@/lib/format";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { parsePeriod } from "@/server/services/commercial/period";
import { assignableSellers, listMerchantsAdmin, listVisits } from "@/server/services/commercial/queries";

type Search = Promise<{ desde?: string; hasta?: string; vendedor?: string; estado?: string; resultado?: string; proposito?: string; comercio?: string }>;

export default async function AdminVisits({ searchParams }: { searchParams: Search }) {
  await requireStaffPermission("admin.visits");
  const sp = await searchParams;
  const db = getDb();
  // Pendientes: sin filtro de fechas por defecto (incluye vencidas y futuras).
  const period = sp.desde || sp.hasta || sp.estado !== "scheduled" ? parsePeriod(sp.desde, sp.hasta) : undefined;
  const [rows, sellers, merchants] = await Promise.all([
    listVisits(db, {
      period,
      sellerId: isUuid(sp.vendedor) ? sp.vendedor : undefined,
      merchantId: isUuid(sp.comercio) ? sp.comercio : undefined,
      status: sp.estado,
      result: sp.resultado,
      purpose: sp.proposito,
    }),
    assignableSellers(db),
    listMerchantsAdmin(db),
  ]);
  const tomorrow = new Date(Date.now() + 86_400_000);
  tomorrow.setUTCHours(13, 0, 0, 0);
  return (
    <>
      <h1 className="text-2xl font-semibold">Visitas ({rows.length})</h1>
      <Details summary="Crear y asignar una visita">
        <ActionForm action={scheduleVisitAction} submitLabel="Asignar visita">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Comercio">
              <Select name="merchantId" required>
                {merchants.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.address ? ` · ${m.address}` : ""}
                  </option>
                ))}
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
            <Field label="Propósito">
              <Select name="purpose">
                {Object.entries(visitPurposeLabels).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Fecha y hora">
              <Input type="datetime-local" name="scheduledFor" required defaultValue={toLocalInput(tomorrow)} />
            </Field>
          </div>
          <Field label="Notas para el vendedor">
            <Textarea name="plannedNotes" rows={2} />
          </Field>
        </ActionForm>
      </Details>
      <PeriodFilters sp={sp} sellers={sellers} exportHref={`/admin/exportar/visitas${queryString(sp)}`}>
        <FilterField label="Estado">
          <Select name="estado" defaultValue={sp.estado ?? ""}>
            <option value="">Todas</option>
            <option value="scheduled">Pendientes</option>
            <option value="done">Realizadas</option>
            <option value="failed">Fallidas o canceladas</option>
            <option value="cancelled">Canceladas</option>
          </Select>
        </FilterField>
        <FilterField label="Resultado">
          <Select name="resultado" defaultValue={sp.resultado ?? ""}>
            <option value="">Todos</option>
            {Object.entries(visitResultLabels).map(([v, { label }]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Propósito">
          <Select name="proposito" defaultValue={sp.proposito ?? ""}>
            <option value="">Todos</option>
            {Object.entries(visitPurposeLabels).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </FilterField>
        {sp.comercio && <input type="hidden" name="comercio" value={sp.comercio} />}
      </PeriodFilters>
      <Card>
        <Table head={["Fecha", "Comercio", "Vendedor", "Propósito", "Estado / resultado", "Observaciones"]}>
          {rows.map((v) => (
            <tr key={v.id}>
              <Td>
                {formatDateTimeAr(v.doneAt ?? v.scheduledFor)}
                {v.status === "scheduled" && v.scheduledFor && v.scheduledFor < new Date() && <span className="block text-xs text-red-600">vencida</span>}
              </Td>
              <Td>
                <Link className="text-indigo-700 hover:underline" href={`/admin/comercios/${v.merchantId}`}>
                  {v.merchantName}
                </Link>
              </Td>
              <Td>{v.sellerName}</Td>
              <Td>{visitPurposeLabels[v.purpose]}</Td>
              <Td>{v.status === "done" ? <VisitResult value={v.result} /> : <VisitStatus value={v.status} />}</Td>
              <Td className="max-w-xs whitespace-pre-line text-neutral-600">{v.notes ?? v.plannedNotes ?? ""}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
