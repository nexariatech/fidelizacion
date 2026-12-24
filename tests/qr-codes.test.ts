import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { auditLog, merchants, qrCodes } from "@/server/db/schema";
import type { StaffContext } from "@/server/auth/context";
import { createProspect } from "@/server/services/commercial/merchants";
import {
  batchQrCodes,
  createQrBatch,
  linkQrCode,
  listQrBatches,
  merchantQrCodes,
  resolveQrCode,
  unlinkQrCode,
} from "@/server/services/commercial/qr-codes";
import { createMerchant, createPlatformAdmin, createPlatformUser, createSeller, setupTestDb } from "./helpers";

let db: Db;
let close: () => Promise<void>;
let admin: StaffContext;

beforeAll(async () => {
  ({ db, close } = await setupTestDb());
  admin = await createPlatformAdmin(db);
});
afterAll(async () => close());

const prospect = (seller: StaffContext) =>
  createProspect(db, seller, { name: `Kiosco ${randomUUID()}`, address: `Calle ${randomUUID()}` });

async function newCodes(quantity: number) {
  const { batchId } = await createQrBatch(db, admin, { quantity });
  return { batchId, codes: (await batchQrCodes(db, batchId)).map((c) => c.code) };
}
const newCode = async () => (await newCodes(1)).codes[0];

describe("generar carteles QR", () => {
  it("solo quien administra comercios puede generarlos", async () => {
    const seller = await createSeller(db);
    await expect(createQrBatch(db, seller, { quantity: 1 })).rejects.toMatchObject({ code: "forbidden" });
    const billingOnly = await createPlatformUser(db, "admin", ["admin.billing"]);
    await expect(createQrBatch(db, billingOnly, { quantity: 1 })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("genera la cantidad pedida con códigos únicos y sin caracteres confusos", async () => {
    const { batchId, codes } = await newCodes(200);
    expect(codes).toHaveLength(200);
    expect(new Set(codes).size).toBe(200);
    for (const code of codes) expect(code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect((await listQrBatches(db)).find((b) => b.batchId === batchId)).toMatchObject({ total: 200, linked: 0 });
    const [entry] = await db.select().from(auditLog).where(eq(auditLog.entityId, batchId));
    expect(entry).toMatchObject({ action: "qr.batch_created", data: { quantity: 200 } });
  });

  it("limita la cantidad entre 1 y 200", async () => {
    for (const quantity of [0, -1, 201, 1.5, Number.NaN]) {
      await expect(createQrBatch(db, admin, { quantity })).rejects.toMatchObject({ code: "invalid_input" });
    }
  });
});

describe("vincular carteles QR", () => {
  it("el vendedor titular vincula escribiendo el código en minúsculas y con guion", async () => {
    const seller = await createSeller(db);
    const m = await prospect(seller);
    const code = await newCode();
    const typed = ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4).toLowerCase()} `;
    await linkQrCode(db, seller, { code: typed, merchantId: m.id });
    expect(await merchantQrCodes(db, m.id)).toMatchObject([{ code }]);
    const [row] = await db.select().from(qrCodes).where(eq(qrCodes.code, code));
    expect(row.linkedBy).toBe(seller.staffUserId);
    expect(row.linkedAt).toBeInstanceOf(Date);
  });

  it("un vendedor sin acceso al comercio no puede vincular ni desvincular", async () => {
    const owner = await createSeller(db);
    const other = await createSeller(db);
    const m = await prospect(owner);
    const code = await newCode();
    await expect(linkQrCode(db, other, { code, merchantId: m.id })).rejects.toMatchObject({ code: "not_found" });
    const linked = await linkQrCode(db, owner, { code, merchantId: m.id });
    await expect(unlinkQrCode(db, other, { qrId: linked.id, merchantId: m.id })).rejects.toMatchObject({ code: "not_found" });
  });

  it("un código que no existe avisa con su propio mensaje", async () => {
    const m = await prospect(admin);
    await expect(linkQrCode(db, admin, { code: "NOEXISTE", merchantId: m.id })).rejects.toMatchObject({
      code: "not_found",
      message: "Ese código de QR no existe.",
    });
  });

  it("no pisa un cartel vinculado a otro comercio", async () => {
    const a = await prospect(admin);
    const b = await prospect(admin);
    const code = await newCode();
    await linkQrCode(db, admin, { code, merchantId: a.id });
    await expect(linkQrCode(db, admin, { code, merchantId: b.id })).rejects.toMatchObject({ code: "qr_already_linked" });
    expect((await resolveQrCode(db, code))?.merchantId).toBe(a.id);
  });

  it("de dos vinculaciones simultáneas gana exactamente una", async () => {
    const a = await prospect(admin);
    const b = await prospect(admin);
    const code = await newCode();
    const results = await Promise.allSettled([
      linkQrCode(db, admin, { code, merchantId: a.id }),
      linkQrCode(db, admin, { code, merchantId: b.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "qr_already_linked" } });
  });

  it("repetir la vinculación al mismo comercio no hace nada", async () => {
    const m = await prospect(admin);
    const code = await newCode();
    const first = await linkQrCode(db, admin, { code, merchantId: m.id });
    const again = await linkQrCode(db, admin, { code, merchantId: m.id });
    expect(again.linkedAt).toEqual(first.linkedAt);
    const entries = await db.select().from(auditLog).where(and(eq(auditLog.entityId, first.id), eq(auditLog.action, "qr.linked")));
    expect(entries).toHaveLength(1);
  });

  it("desvinculado, se puede vincular a otro comercio", async () => {
    const a = await prospect(admin);
    const b = await prospect(admin);
    const code = await newCode();
    const linked = await linkQrCode(db, admin, { code, merchantId: a.id });
    await unlinkQrCode(db, admin, { qrId: linked.id, merchantId: a.id });
    expect(await merchantQrCodes(db, a.id)).toEqual([]);
    await expect(unlinkQrCode(db, admin, { qrId: linked.id, merchantId: a.id })).rejects.toMatchObject({ code: "not_found" });
    await linkQrCode(db, admin, { code, merchantId: b.id });
    // Una ficha vieja de A no puede desvincular el cartel que ahora es de B.
    await expect(unlinkQrCode(db, admin, { qrId: linked.id, merchantId: a.id })).rejects.toMatchObject({ code: "not_found" });
    expect((await resolveQrCode(db, code))?.merchantId).toBe(b.id);
    const [entry] = await db.select().from(auditLog).where(and(eq(auditLog.entityId, linked.id), eq(auditLog.action, "qr.unlinked")));
    expect(entry).toMatchObject({ merchantId: a.id, data: { code } });
  });
});

describe("escanear un cartel", () => {
  it("un código desconocido no resuelve y uno sin vincular no lleva a ningún comercio", async () => {
    expect(await resolveQrCode(db, "NOEXISTE")).toBeNull();
    const code = await newCode();
    expect(await resolveQrCode(db, code.toLowerCase())).toMatchObject({ code, merchantId: null, slug: null, joinable: false });
  });

  it("solo lleva al alta si el comercio está activo y tiene programa", async () => {
    const pending = await prospect(admin);
    const { merchant } = await createMerchant(db);
    const [c1, c2] = (await newCodes(2)).codes;
    await linkQrCode(db, admin, { code: c1, merchantId: pending.id });
    await linkQrCode(db, admin, { code: c2, merchantId: merchant.id });
    expect(await resolveQrCode(db, c1)).toMatchObject({ merchantId: pending.id, slug: pending.slug, joinable: false });
    expect(await resolveQrCode(db, c2)).toMatchObject({ merchantId: merchant.id, slug: merchant.slug, joinable: true });
    await db.update(merchants).set({ status: "suspended" }).where(eq(merchants.id, merchant.id));
    expect(await resolveQrCode(db, c2)).toMatchObject({ joinable: false });
  });

  it("para imprimir solo se ofrecen los códigos libres", async () => {
    const m = await prospect(admin);
    const { batchId, codes } = await newCodes(3);
    await linkQrCode(db, admin, { code: codes[0], merchantId: m.id });
    expect((await batchQrCodes(db, batchId)).map((c) => c.code).sort()).toEqual(codes.slice(1).sort());
    expect((await listQrBatches(db)).find((b) => b.batchId === batchId)).toMatchObject({ total: 3, linked: 1 });
  });
});
