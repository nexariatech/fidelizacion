import { createProspectAction, updateMerchantAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { LocationField } from "@/components/location-field";
import { Field, Input, Select } from "@/components/ui";
import { Textarea } from "@/components/commercial";
import { merchantCategories } from "@/lib/merchant-categories";

type MerchantValues = {
  id: string;
  name: string;
  legalName: string | null;
  taxId: string | null;
  category: string | null;
  address: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  notes: string | null;
  zoneId: string | null;
};

type Option = { id: string; name: string };

// Formulario de comercio: alta (sin merchant) o edición. Nombre, razón social,
// CUIT y zona solo los edita el admin.
export function MerchantForm({
  merchant,
  isAdmin,
  sellers,
  zones,
  returnTo,
}: {
  merchant?: MerchantValues;
  isAdmin: boolean;
  sellers?: { id: string; fullName: string }[];
  zones?: Option[];
  returnTo?: "admin" | "vendedor";
}) {
  const editing = Boolean(merchant);
  const lockSensitive = editing && !isAdmin;
  return (
    <ActionForm action={editing ? updateMerchantAction : createProspectAction} submitLabel={editing ? "Guardar datos" : "Dar de alta"}>
      {merchant && <input type="hidden" name="merchantId" value={merchant.id} />}
      {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nombre del comercio" hint={lockSensitive ? "Solo lo cambia el administrador" : undefined}>
          <Input name="name" required defaultValue={merchant?.name} readOnly={lockSensitive} />
        </Field>
        <Field label="Razón social" hint={lockSensitive ? "Solo la cambia el administrador" : undefined}>
          <Input name="legalName" minLength={2} defaultValue={merchant?.legalName ?? ""} readOnly={lockSensitive} />
        </Field>
        <Field label="CUIT" hint={lockSensitive ? "Solo lo cambia el administrador" : "11 dígitos. Evita cargar el mismo comercio dos veces"}>
          <Input
            name="taxId"
            inputMode="numeric"
            pattern="[0-9\-\s]{11,14}"
            placeholder="30-12345678-9"
            defaultValue={merchant?.taxId ?? ""}
            readOnly={lockSensitive}
          />
        </Field>
        <Field label="Rubro">
          <Select name="category" defaultValue={merchant?.category ?? ""}>
            <option value="">
              Elegí un rubro
            </option>
            {/* Comercios cargados antes de la lista cerrada: se conserva su rubro actual. */}
            {merchant?.category && !(merchantCategories as readonly string[]).includes(merchant.category) && (
              <option value={merchant.category}>{merchant.category}</option>
            )}
            {merchantCategories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Localidad">
          <Input name="city" defaultValue={merchant?.city ?? ""} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Dirección">
            <Input name="address" placeholder="Av. Corrientes 1234" defaultValue={merchant?.address ?? ""} />
          </Field>
        </div>
        <Field label="Responsable / contacto">
          <Input name="contactName" defaultValue={merchant?.contactName ?? ""} />
        </Field>
        <Field label="Teléfono">
          <Input name="contactPhone" type="tel" defaultValue={merchant?.contactPhone ?? ""} />
        </Field>
        <Field label="Email de contacto">
          <Input name="contactEmail" type="email" defaultValue={merchant?.contactEmail ?? ""} />
        </Field>
        {isAdmin && zones && (
          <Field label="Zona">
            <Select name="zoneId" defaultValue={merchant?.zoneId ?? ""}>
              <option value="">Sin zona</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!editing && (
          <Field label="Estado">
            <Select name="commercialStatus" defaultValue="potential">
              <option value="potential">Potencial</option>
              <option value="negotiating">En negociación</option>
            </Select>
          </Field>
        )}
        {!editing && isAdmin && sellers && (
          <Field label="Vendedor titular">
            <Select name="titularSellerId" defaultValue="">
              <option value="">Sin asignar</option>
              {sellers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <LocationField defaultLat={merchant?.lat} defaultLng={merchant?.lng} />
      <Field label="Observaciones">
        <Textarea name="notes" rows={3} defaultValue={merchant?.notes ?? ""} />
      </Field>
      {!editing && isAdmin && (
        <label className="flex items-center gap-2 text-sm text-neutral-700">
          <input type="checkbox" name="allowDuplicate" /> Crear aunque parezca duplicado
        </label>
      )}
    </ActionForm>
  );
}
