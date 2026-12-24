import { NextResponse, type NextRequest } from "next/server";
import QRCode from "qrcode";
import { publicOrigin } from "@/lib/origin";
import { hasPermission } from "@/server/auth/context";
import { getViewer } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { batchQrCodes } from "@/server/services/commercial/qr-codes";

// Hoja A4 para imprimir los carteles de un lote. Solo salen los libres:
// reimprimir uno en uso dejaría dos comercios con el mismo cartel.
export async function GET(_: NextRequest, { params }: { params: Promise<{ batchId: string }> }) {
  const viewer = await getViewer();
  if (!viewer?.staff || !hasPermission(viewer.staff, "admin.merchants")) return new NextResponse("No autorizado", { status: 403 });
  const { batchId } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(batchId)) return new NextResponse("No encontrado", { status: 404 });

  const origin = await publicOrigin();
  const codes = await batchQrCodes(getDb(), batchId);
  const cards = await Promise.all(
    codes.map(async ({ code }) => {
      // margin 4: zona blanca mínima; corrección "Q": sigue leyéndose con el cartel gastado.
      const svg = await QRCode.toString(`${origin}/q/${code}`, { type: "svg", errorCorrectionLevel: "Q", margin: 4 });
      return `<figure>${svg}<figcaption>${code}</figcaption></figure>`;
    }),
  );

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Carteles QR</title>
<style>
  @page { size: A4; margin: 10mm; }
  body { margin: 0; font-family: sans-serif; }
  button { margin: 10px; padding: 8px 16px; }
  main { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6mm; }
  figure { margin: 0; text-align: center; break-inside: avoid; }
  svg { width: 100%; height: auto; }
  figcaption { font: bold 14pt monospace; letter-spacing: 2px; }
  @media print { button { display: none; } }
</style>
</head>
<body>
<button onclick="window.print()">Imprimir</button>
${cards.length ? `<main>${cards.join("")}</main>` : "<p>No quedan carteles libres en este lote.</p>"}
</body>
</html>`;

  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
