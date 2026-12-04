import {
  cancelVisitAction,
  editVisitAction,
  recordVisitAction,
  rescheduleVisitAction,
  scheduleVisitAction,
} from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Textarea } from "@/components/commercial";
import { Field, Input, Select } from "@/components/ui";
import { visitPurposeLabels, visitResultLabels } from "@/lib/commercial-labels";
import { toLocalInput } from "@/lib/format";

type Seller = { id: string; fullName: string };

function PurposeSelect({ defaultValue }: { defaultValue?: string }) {
  return (
    <Select name="purpose" defaultValue={defaultValue ?? "prospecting"} required>
      {Object.entries(visitPurposeLabels).map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </Select>
  );
}

function ResultSelect({ defaultValue }: { defaultValue?: string | null }) {
  return (
    <Select name="result" defaultValue={defaultValue ?? "successful"} required>
      {Object.entries(visitResultLabels).map(([value, { label }]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </Select>
  );
}

function SellerSelect({ sellers, defaultValue, name = "sellerId", emptyLabel }: { sellers: Seller[]; defaultValue?: string; name?: string; emptyLabel: string }) {
  return (
    <Select name={name} defaultValue={defaultValue ?? ""}>
      <option value="">{emptyLabel}</option>
      {sellers.map((s) => (
        <option key={s.id} value={s.id}>
          {s.fullName}
        </option>
      ))}
    </Select>
  );
}

// Registro de lo que pasó. Con visitId cierra una visita programada.
export function RecordVisitForm({ merchantId, visitId, purpose }: { merchantId: string; visitId?: string; purpose?: string }) {
  return (
    <ActionForm action={recordVisitAction} submitLabel="Registrar visita">
      <input type="hidden" name="merchantId" value={merchantId} />
      {visitId && <input type="hidden" name="visitId" value={visitId} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Motivo / tipo de gestión">
          <PurposeSelect defaultValue={purpose} />
        </Field>
        <Field label="Resultado">
          <ResultSelect />
        </Field>
        <Field label="Fecha y hora" hint="Vacío = ahora">
          <Input type="datetime-local" name="doneAt" />
        </Field>
        <Field label="Nueva visita (si no estaba, estaba cerrado o se reprograma)">
          <Input type="datetime-local" name="rescheduleFor" />
        </Field>
      </div>
      <Field label="Observaciones">
        <Textarea name="notes" rows={3} placeholder="Qué se habló, próximos pasos…" />
      </Field>
    </ActionForm>
  );
}

export function ScheduleVisitForm({ merchantId, sellers, defaultSellerId }: { merchantId: string; sellers?: Seller[]; defaultSellerId?: string }) {
  const tomorrow = new Date(Date.now() + 86_400_000);
  tomorrow.setUTCHours(13, 0, 0, 0); // 10:00 en Argentina
  return (
    <ActionForm action={scheduleVisitAction} submitLabel="Programar visita">
      <input type="hidden" name="merchantId" value={merchantId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Propósito">
          <PurposeSelect />
        </Field>
        <Field label="Fecha y hora">
          <Input type="datetime-local" name="scheduledFor" required defaultValue={toLocalInput(tomorrow)} />
        </Field>
        {sellers && (
          <Field label="Vendedor">
            <SellerSelect sellers={sellers} defaultValue={defaultSellerId} emptyLabel="Yo" />
          </Field>
        )}
      </div>
      <Field label="Notas para la visita">
        <Textarea name="plannedNotes" rows={2} />
      </Field>
    </ActionForm>
  );
}

export function RescheduleVisitForm({ visitId, sellers, current }: { visitId: string; sellers?: Seller[]; current: Date | null }) {
  return (
    <ActionForm action={rescheduleVisitAction} submitLabel="Reprogramar" variant="secondary">
      <input type="hidden" name="visitId" value={visitId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nueva fecha">
          <Input type="datetime-local" name="scheduledFor" required defaultValue={current ? toLocalInput(current) : undefined} />
        </Field>
        {sellers && (
          <Field label="Reasignar a">
            <SellerSelect sellers={sellers} emptyLabel="Mismo vendedor" />
          </Field>
        )}
      </div>
      <Field label="Motivo">
        <Input name="reason" required minLength={2} />
      </Field>
    </ActionForm>
  );
}

export function CancelVisitForm({ visitId }: { visitId: string }) {
  return (
    <ActionForm action={cancelVisitAction} submitLabel="Cancelar visita" variant="danger">
      <input type="hidden" name="visitId" value={visitId} />
      <Field label="Motivo">
        <Input name="reason" required minLength={2} />
      </Field>
    </ActionForm>
  );
}

export function EditVisitForm({ visitId, result, notes }: { visitId: string; result: string | null; notes: string | null }) {
  return (
    <ActionForm action={editVisitAction} submitLabel="Guardar corrección" variant="secondary">
      <input type="hidden" name="visitId" value={visitId} />
      <Field label="Resultado">
        <ResultSelect defaultValue={result} />
      </Field>
      <Field label="Observaciones">
        <Textarea name="notes" rows={3} defaultValue={notes ?? ""} />
      </Field>
    </ActionForm>
  );
}
