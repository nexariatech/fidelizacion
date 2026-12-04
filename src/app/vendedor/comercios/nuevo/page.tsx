import { MerchantForm } from "@/components/crm/merchant-form";
import { Card } from "@/components/ui";
import { requireSellerArea } from "@/server/auth/session";

export default async function NewMerchant() {
  await requireSellerArea();
  return (
    <>
      <h1 className="text-2xl font-semibold">Nuevo comercio</h1>
      <Card>
        <p className="mb-4 text-sm text-neutral-600">
          Podés cargar cualquier comercio, esté o no en tu lista: quedás como vendedor titular. Si ya existe (mismo CUIT, teléfono o nombre y
          dirección), te avisamos.
        </p>
        <MerchantForm isAdmin={false} returnTo="vendedor" />
      </Card>
    </>
  );
}
