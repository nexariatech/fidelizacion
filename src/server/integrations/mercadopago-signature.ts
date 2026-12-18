import { createHmac, timingSafeEqual } from "node:crypto";

// Validación de la firma de los webhooks de Mercado Pago (función pura).
// Header x-signature = "ts=<ts>,v1=<hash>"; el hash es HMAC-SHA256 hex de
//   id:<data.id>;request-id:<x-request-id>;ts:<ts>;
// con la clave secreta del webhook. data.id viene en la query string y, si es
// alfanumérico, se usa en minúsculas.
export function verifyMercadoPagoSignature(input: {
  secret: string | undefined | null;
  signatureHeader: string | null | undefined;
  requestId: string | null | undefined;
  dataId: string | null | undefined;
}): boolean {
  const { secret, signatureHeader, requestId, dataId } = input;
  if (!secret || !signatureHeader || !requestId || !dataId) return false;
  let ts: string | undefined;
  let v1: string | undefined;
  for (const part of signatureHeader.split(",")) {
    const [k, ...rest] = part.split("=");
    const value = rest.join("=").trim();
    if (k.trim() === "ts") ts = value;
    else if (k.trim() === "v1") v1 = value;
  }
  if (!ts || !v1 || !/^[0-9a-f]+$/i.test(v1)) return false;
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  const manifest = `id:${id};request-id:${requestId};ts:${ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest();
  const received = Buffer.from(v1, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
