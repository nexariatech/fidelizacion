import { createOperatingMerchantAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { MerchantForm } from "@/components/crm/merchant-form";
import { Card, Field, Input, Select } from "@/components/ui";
import { requireStaffPermission } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { assignableSellers, listZones } from "@/server/services/commercial/queries";

export default async function AdminNewMerchant() {
  await requireStaffPermission("admin.merchants");
  const db = getDb();
  const [sellers, zones] = await Promise.all([assignableSellers(db), listZones(db)]);
  return (
    <>
      <h1 className="text-2xl font-semibold">Nuevo comercio</h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Comercio potencial (para vender)">
          <MerchantForm isAdmin sellers={sellers} zones={zones.filter((z) => z.active)} returnTo="admin" />
        </Card>
        <Card title="Comercio que ya opera (alta directa)">
          <p className="mb-3 text-sm text-neutral-600">Crea programa, primera sucursal y dueño. El dueño debe haberse registrado antes como personal de comercio.</p>
          <ActionForm action={createOperatingMerchantAction} submitLabel="Crear comercio">
            <Field label="Nombre">
              <Input name="name" required />
            </Field>
            <Field label="Identificador corto (opcional)" hint="Se genera del nombre si lo dejás vacío. Ej: cafe-central">
              <Input name="slug" placeholder="cafe-central" />
            </Field>
            <Field label="Primera sucursal">
              <Input name="branchName" defaultValue="Casa central" required />
            </Field>
            <Field label="Email del dueño">
              <Input name="ownerEmail" type="email" required />
            </Field>
            <Field label="Nombre del programa">
              <Input name="programName" defaultValue="Club de puntos" required />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Puntos">
                <Input name="pointsPerUnit" type="number" min={1} defaultValue={1} required />
              </Field>
              <Field label="Por cada ($)">
                <Input name="unitAmount" inputMode="decimal" defaultValue="100" required />
              </Field>
            </div>
            <Field label="Calcular sobre">
              <Select name="accrualBase" defaultValue="total">
                <option value="total">Importe total</option>
                <option value="eligible">Importe elegible</option>
              </Select>
            </Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
