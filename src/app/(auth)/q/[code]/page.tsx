import Link from "next/link";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui";
import { getViewer } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { resolveQrCode } from "@/server/services/commercial/qr-codes";

// Destino de los carteles impresos. Se resuelve en cada escaneo y la redirección
// es temporal: el cartel se puede volver a vincular a otro comercio.
export const dynamic = "force-dynamic";

export default async function QrPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const qr = await resolveQrCode(getDb(), code);
  if (qr?.joinable) redirect(`/unirse/${qr.slug}`);

  const viewer = qr ? await getViewer() : null;
  const staff = viewer?.staff;
  const isSeller = Boolean(staff?.active && (staff.platformRole === "seller" || staff.platformRole === "admin"));
  if (qr && !qr.merchantId && isSeller) redirect(`/vendedor/qr/${qr.code}`);

  return (
    <Card title="Este QR todavía no está activo">
      <p className="text-sm text-neutral-600">
        {isSeller && qr?.merchantId ? "El cartel ya está vinculado, pero el comercio todavía no está operando." : "Vuelve a escanearlo más adelante."}
      </p>
      {/* El vendedor puede escanear el cartel sin sesión: al ingresar vuelve acá y lo vincula. */}
      {qr && !qr.merchantId && !viewer && (
        <p className="mt-4 text-sm">
          <Link href={`/login?next=${encodeURIComponent(`/q/${qr.code}`)}`} className="font-medium text-brand-700">
            Soy vendedor: ingresar para vincularlo
          </Link>
        </p>
      )}
    </Card>
  );
}
