import Link from "next/link";
import { linkQrCodeAction } from "@/app/actions/commercial";
import { ActionForm } from "@/components/action-form";
import { Card, Empty, Field, Select } from "@/components/ui";
import { hasPermission, type StaffContext } from "@/server/auth/context";
import { requireSellerArea } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { merchantAccess, requireMerchantAccess } from "@/server/services/commercial/access";
import { listMerchantsAdmin, sellerPortfolio } from "@/server/services/commercial/queries";
import { resolveQrCode } from "@/server/services/commercial/qr-codes";

// Vinculación de un cartel escaneado en el momento de la venta.
export default async function LinkQrPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { staff } = await requireSellerArea();
  const qr = await resolveQrCode(getDb(), code);

  return (
    <Card title={qr ? `Cartel ${qr.code}` : "Cartel QR"}>
      {!qr ? <Empty>Ese código de QR no existe.</Empty> : qr.merchantId ? <Linked staff={staff} merchantId={qr.merchantId} /> : <LinkForm staff={staff} code={qr.code} />}
    </Card>
  );
}

// El nombre del comercio solo se muestra a quien tiene acceso a su ficha.
async function Linked({ staff, merchantId }: { staff: StaffContext; merchantId: string }) {
  const db = getDb();
  if (!(await merchantAccess(db, staff, merchantId))) return <Empty>Este cartel ya está vinculado.</Empty>;
  const { merchant } = await requireMerchantAccess(db, staff, merchantId, undefined, { allowVisitOnly: true });
  return (
    <p className="text-sm">
      Vinculado a{" "}
      <Link className="font-medium text-brand-700 hover:underline" href={`/vendedor/comercios/${merchant.id}`}>
        {merchant.name}
      </Link>
      .
    </p>
  );
}

async function LinkForm({ staff, code }: { staff: StaffContext; code: string }) {
  const db = getDb();
  const merchants = hasPermission(staff, "admin.merchants")
    ? await listMerchantsAdmin(db)
    : // Los que solo ve por una visita asignada no son de su cartera.
      (await sellerPortfolio(db, staff)).filter((m) => m.access !== "visit");
  const options = merchants.filter((m) => m.commercialStatus !== "terminated");

  return (
    <div className="space-y-4">
      {options.length === 0 ? (
        <Empty>No tenés comercios en tu cartera.</Empty>
      ) : (
        <ActionForm action={linkQrCodeAction} submitLabel="Vincular">
          <input type="hidden" name="code" value={code} />
          <Field label="Comercio">
            <Select name="merchantId" defaultValue="" required>
              <option value="" disabled>
                Elegí un comercio
              </option>
              {options.map((m) => (
                <option key={m.id} value={m.id}>
                  {[m.name, m.address].filter(Boolean).join(" · ")}
                </option>
              ))}
            </Select>
          </Field>
        </ActionForm>
      )}
      <p className="text-sm text-neutral-600">
        ¿No está en la lista?{" "}
        <Link className="font-medium text-brand-700 hover:underline" href="/vendedor/comercios/nuevo">
          Cargalo
        </Link>{" "}
        y después escribí el código {code} en su ficha.
      </p>
    </div>
  );
}
