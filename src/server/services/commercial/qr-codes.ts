import { randomInt, randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, isNull, min } from "drizzle-orm";
import { z } from "zod";
import type { Db, DbOrTx } from "../../db/client";
import { merchants, qrCodes } from "../../db/schema";
import { requirePermission, type StaffContext } from "../../auth/context";
import { DomainError } from "../../domain/errors";
import { parse } from "../../domain/validation";
import { audit } from "../audit";
import { findJoinableMerchant } from "../enrollment";
import { requireMerchantAccess } from "./access";

// Carteles con QR impresos por adelantado: apuntan a /q/<código> y el código se
// vincula a un comercio al concretar la venta.

// Sin 0/O ni 1/I/L: el código se tipea a mano leyéndolo del cartel.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;

export function normalizeQrCode(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const randomCode = () => Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

const unknownCode = () => new DomainError("not_found", "Ese código de QR no existe.");

const batchInput = z.object({ quantity: z.number().int().min(1).max(200) });

export async function createQrBatch(db: Db, ctx: StaffContext, rawInput: z.input<typeof batchInput>) {
  requirePermission(ctx, "admin.merchants");
  const { quantity } = parse(batchInput, rawInput);
  const batchId = randomUUID();
  await db.transaction(async (tx) => {
    // ponytail: una colisión (1 en ~10^9) choca con el unique y falla el lote; se genera de nuevo a mano.
    await tx.insert(qrCodes).values(Array.from({ length: quantity }, () => ({ code: randomCode(), batchId, createdBy: ctx.staffUserId })));
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "qr.batch_created",
      entityType: "qr_batch",
      entityId: batchId,
      data: { quantity },
    });
  });
  return { batchId };
}

const linkInput = z.object({ code: z.string().max(40), merchantId: z.uuid() });

export async function linkQrCode(db: Db, ctx: StaffContext, rawInput: z.input<typeof linkInput>) {
  const input = parse(linkInput, rawInput);
  const code = normalizeQrCode(input.code);
  return db.transaction(async (tx) => {
    await requireMerchantAccess(tx, ctx, input.merchantId, "merchants.edit");
    // La condición va en el mismo update: de dos vinculaciones simultáneas gana una sola.
    const [linked] = await tx
      .update(qrCodes)
      .set({ merchantId: input.merchantId, linkedAt: new Date(), linkedBy: ctx.staffUserId })
      .where(and(eq(qrCodes.code, code), isNull(qrCodes.merchantId)))
      .returning();
    if (!linked) {
      const [current] = await tx.select().from(qrCodes).where(eq(qrCodes.code, code));
      if (!current) throw unknownCode();
      if (current.merchantId !== input.merchantId) throw new DomainError("qr_already_linked");
      return current;
    }
    await audit(tx, {
      merchantId: input.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "qr.linked",
      entityType: "qr_code",
      entityId: linked.id,
      data: { code },
    });
    return linked;
  });
}

const unlinkInput = z.object({ qrId: z.uuid(), merchantId: z.uuid() });

export async function unlinkQrCode(db: Db, ctx: StaffContext, rawInput: z.input<typeof unlinkInput>) {
  const { qrId, merchantId } = parse(unlinkInput, rawInput);
  await db.transaction(async (tx) => {
    await requireMerchantAccess(tx, ctx, merchantId, "merchants.edit");
    const [unlinked] = await tx
      .update(qrCodes)
      .set({ merchantId: null, linkedAt: null, linkedBy: null })
      // Solo si sigue siendo de este comercio: la ficha pudo quedar vieja.
      .where(and(eq(qrCodes.id, qrId), eq(qrCodes.merchantId, merchantId)))
      .returning();
    if (!unlinked) throw unknownCode();
    await audit(tx, {
      merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "qr.unlinked",
      entityType: "qr_code",
      entityId: unlinked.id,
      data: { code: unlinked.code },
    });
  });
}

// Lo que se abre al escanear: a qué comercio lleva y si ya se le pueden sumar clientes.
export async function resolveQrCode(db: DbOrTx, rawCode: string) {
  const [qr] = await db
    .select({ code: qrCodes.code, merchantId: qrCodes.merchantId, slug: merchants.slug })
    .from(qrCodes)
    .leftJoin(merchants, eq(merchants.id, qrCodes.merchantId))
    .where(eq(qrCodes.code, normalizeQrCode(rawCode)));
  if (!qr) return null;
  const joinable = qr.slug !== null && (await findJoinableMerchant(db, qr.slug)) !== null;
  return { ...qr, joinable };
}

export async function listQrBatches(db: DbOrTx) {
  const createdAt = min(qrCodes.createdAt);
  return db
    .select({ batchId: qrCodes.batchId, createdAt, total: count(), linked: count(qrCodes.merchantId) })
    .from(qrCodes)
    .groupBy(qrCodes.batchId)
    .orderBy(desc(createdAt));
}

// Solo los libres: reimprimir uno en uso dejaría dos comercios con el mismo cartel.
export async function batchQrCodes(db: DbOrTx, batchId: string) {
  return db
    .select({ code: qrCodes.code })
    .from(qrCodes)
    .where(and(eq(qrCodes.batchId, batchId), isNull(qrCodes.merchantId)))
    .orderBy(asc(qrCodes.code));
}

export async function merchantQrCodes(db: DbOrTx, merchantId: string) {
  return db
    .select({ id: qrCodes.id, code: qrCodes.code })
    .from(qrCodes)
    .where(eq(qrCodes.merchantId, merchantId))
    .orderBy(asc(qrCodes.linkedAt));
}
