import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/server/db/client";
import { verifyMercadoPagoSignature } from "@/server/integrations/mercadopago-signature";
import { handleMercadoPagoEvent } from "@/server/services/commercial/billing";

export const dynamic = "force-dynamic";

// Webhook de Mercado Pago. Se valida la firma y, en vez de confiar en el cuerpo,
// el servicio vuelve a consultar el estado a la API de Mercado Pago.
export async function POST(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const body = (await request.json().catch(() => null)) as { type?: string; topic?: string; data?: { id?: string | number } } | null;
  const dataId = q.get("data.id") ?? (body?.data?.id != null ? String(body.data.id) : null);

  const valid = verifyMercadoPagoSignature({
    secret: process.env.MERCADOPAGO_WEBHOOK_SECRET,
    signatureHeader: request.headers.get("x-signature"),
    requestId: request.headers.get("x-request-id"),
    // La firma se calcula con el data.id de la query string.
    dataId: q.get("data.id"),
  });
  if (!valid) return new NextResponse("Firma inválida", { status: 401 });

  const topic = q.get("type") ?? q.get("topic") ?? body?.type ?? body?.topic ?? "";
  if (!dataId || !topic) return NextResponse.json({ ok: true, ignored: true });
  try {
    const result = await handleMercadoPagoEvent(getDb(), { topic, id: dataId });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    // 500: Mercado Pago reintenta la notificación.
    console.error("[mercadopago-webhook]", topic, dataId, error);
    return new NextResponse("Error al procesar", { status: 500 });
  }
}
