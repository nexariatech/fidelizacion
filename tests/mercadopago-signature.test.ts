import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyMercadoPagoSignature } from "@/server/integrations/mercadopago-signature";

const secret = "clave-secreta";
const requestId = "req-123";
const dataId = "ABC123";

function sign(ts: string, id = dataId.toLowerCase(), key = secret) {
  return createHmac("sha256", key).update(`id:${id};request-id:${requestId};ts:${ts};`).digest("hex");
}

const base = { secret, requestId, dataId, signatureHeader: `ts=1700000000,v1=${sign("1700000000")}` };

describe("firma de webhooks de Mercado Pago", () => {
  it("acepta una firma válida (data.id alfanumérico en minúsculas)", () => {
    expect(verifyMercadoPagoSignature(base)).toBe(true);
  });

  it("acepta data.id numérico", () => {
    const header = `ts=1700000000,v1=${sign("1700000000", "12345")}`;
    expect(verifyMercadoPagoSignature({ ...base, dataId: "12345", signatureHeader: header })).toBe(true);
  });

  it("rechaza si cambia el id, el request-id o el ts", () => {
    expect(verifyMercadoPagoSignature({ ...base, dataId: "OTRO" })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, requestId: "req-999" })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: `ts=1700000001,v1=${sign("1700000000")}` })).toBe(false);
  });

  it("rechaza un hash alterado o con otra clave", () => {
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: `ts=1700000000,v1=${"0".repeat(64)}` })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, secret: "otra" })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: `ts=1700000000,v1=${sign("1700000000", dataId.toLowerCase(), "otra")}` })).toBe(false);
  });

  it("rechaza si falta alguna parte o la clave", () => {
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: null })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: "ts=1700000000" })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: `v1=${sign("1700000000")}` })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: "ts=1700000000,v1=zzzz" })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, requestId: null })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, dataId: null })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, secret: "" })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, secret: undefined })).toBe(false);
  });
});
