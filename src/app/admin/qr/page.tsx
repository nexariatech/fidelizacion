import { createQrBatchAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Table, Td } from "@/components/commercial";
import { Card, Field, Input } from "@/components/ui";
import { formatDateTimeAr } from "@/lib/format";
import { publicOrigin } from "@/lib/origin";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listQrBatches } from "@/server/services/commercial/qr-codes";

export default async function AdminQr() {
  await requireStaffPermission("admin.merchants");
  const batches = await listQrBatches(getDb());
  return (
    <>
      <h1 className="text-2xl font-semibold">Carteles QR</h1>
      <Card title="Generar carteles">
        <p className="mb-4 text-sm text-neutral-600">
          Los QR van a apuntar a <code className="break-all rounded bg-neutral-100 px-1">{await publicOrigin()}/q/…</code>. Revisá el dominio antes de
          imprimir: en papel no se puede cambiar.
        </p>
        <ActionForm action={createQrBatchAction} submitLabel="Generar">
          <Field label="Cantidad" hint="Hasta 200 por lote">
            <Input name="quantity" type="number" min={1} max={200} defaultValue={24} required />
          </Field>
        </ActionForm>
      </Card>
      <Card title="Lotes">
        <Table head={["Generado", "Total", "Vinculados", "Libres", ""]} empty="Todavía no hay carteles.">
          {batches.map((b) => (
            <tr key={b.batchId}>
              <Td>{b.createdAt && formatDateTimeAr(b.createdAt)}</Td>
              <Td>{b.total}</Td>
              <Td>{b.linked}</Td>
              <Td>{b.total - b.linked}</Td>
              <Td>
                {b.total > b.linked && (
                  <a href={`/admin/qr/imprimir/${b.batchId}`} target="_blank" className="font-medium text-brand-700 hover:underline">
                    Imprimir
                  </a>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
