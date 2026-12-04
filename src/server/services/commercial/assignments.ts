import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "../../db/client";
import { merchants, sellerAssignments } from "../../db/schema";
import { hasPermission, type StaffContext } from "../../auth/context";
import { DomainError } from "../../domain/errors";
import { parse } from "../../domain/validation";
import { audit } from "../audit";
import { assignmentIsCurrent, requireAssignableSeller } from "./access";
import { notifyStaff } from "./notifications";

function requireAssigner(ctx: StaffContext) {
  if (!hasPermission(ctx, "admin.sellers") && !hasPermission(ctx, "admin.merchants")) throw new DomainError("forbidden");
}

async function lockMerchant(tx: Tx, merchantId: string) {
  const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, merchantId)).for("update");
  if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");
  return merchant;
}

async function revoke(tx: Tx, ctx: StaffContext, assignmentId: string, reason: string) {
  const [revoked] = await tx
    .update(sellerAssignments)
    .set({ revokedAt: new Date(), revokedBy: ctx.staffUserId, revokeReason: reason })
    .where(and(eq(sellerAssignments.id, assignmentId), isNull(sellerAssignments.revokedAt)))
    .returning();
  return revoked ?? null;
}

// Reemplaza al titular (reasignación definitiva). El anterior conserva su
// historial; la asignación vieja queda revocada, no borrada.
export async function setTitular(tx: Tx, ctx: StaffContext, merchantId: string, sellerId: string | null, reason: string) {
  const merchant = await lockMerchant(tx, merchantId);
  const [current] = await tx
    .select()
    .from(sellerAssignments)
    .where(and(eq(sellerAssignments.merchantId, merchantId), eq(sellerAssignments.kind, "titular"), isNull(sellerAssignments.revokedAt)));
  if (current?.sellerId === sellerId) return current;
  if (sellerId) await requireAssignableSeller(tx, sellerId);
  if (current) await revoke(tx, ctx, current.id, reason);
  let created = null;
  if (sellerId) {
    [created] = await tx
      .insert(sellerAssignments)
      .values({ merchantId, sellerId, kind: "titular", reason, createdBy: ctx.staffUserId })
      .returning();
    if (sellerId !== ctx.staffUserId) {
      await notifyStaff(tx, [sellerId], {
        type: "assignment",
        title: `Te asignaron ${merchant.name}`,
        body: `Sos el vendedor titular. ${reason}`,
        link: `/vendedor/comercios/${merchantId}`,
      });
    }
  }
  await audit(tx, {
    merchantId,
    actorType: "staff",
    actorId: ctx.staffUserId,
    action: "assignment.titular_changed",
    entityType: "merchant",
    entityId: merchantId,
    data: { before: current?.sellerId ?? null, after: sellerId, reason },
  });
  return created;
}

const titularInput = z.object({
  merchantId: z.uuid(),
  sellerId: z.uuid().nullable(),
  reason: z.string().trim().min(2).max(500),
});

export async function assignTitular(db: Db, ctx: StaffContext, rawInput: z.input<typeof titularInput>) {
  requireAssigner(ctx);
  const input = parse(titularInput, rawInput);
  return db.transaction((tx) => setTitular(tx, ctx, input.merchantId, input.sellerId, input.reason));
}

const temporaryInput = z
  .object({
    merchantId: z.uuid(),
    sellerId: z.uuid(),
    kind: z.enum(["temporary", "authorized"]),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().nullish(),
    reason: z.string().trim().min(2).max(500),
  })
  .refine((v) => v.kind !== "temporary" || v.endsAt, "La reasignación temporal necesita fecha de fin")
  .refine((v) => !v.endsAt || v.endsAt > (v.startsAt ?? new Date()), "La fecha de fin debe ser posterior al inicio");

// Reemplazo temporal (con fin) o autorización explícita (fin opcional) para que
// otro vendedor gestione el comercio. Al vencer, el comercio sigue con su
// titular sin hacer nada más.
export async function grantAccess(db: Db, ctx: StaffContext, rawInput: z.input<typeof temporaryInput>) {
  requireAssigner(ctx);
  const input = parse(temporaryInput, rawInput);
  return db.transaction(async (tx) => {
    const merchant = await lockMerchant(tx, input.merchantId);
    await requireAssignableSeller(tx, input.sellerId);
    const [assignment] = await tx
      .insert(sellerAssignments)
      .values({
        merchantId: merchant.id,
        sellerId: input.sellerId,
        kind: input.kind,
        startsAt: input.startsAt ?? new Date(),
        endsAt: input.endsAt ?? null,
        reason: input.reason,
        createdBy: ctx.staffUserId,
      })
      .returning();
    await notifyStaff(tx, [input.sellerId], {
      type: "assignment",
      title: input.kind === "temporary" ? `Reemplazo temporal: ${merchant.name}` : `Te autorizaron a gestionar ${merchant.name}`,
      body: input.endsAt ? `Hasta el ${input.endsAt.toLocaleDateString("es-AR")}. ${input.reason}` : input.reason,
      link: `/vendedor/comercios/${merchant.id}`,
    });
    await audit(tx, {
      merchantId: merchant.id,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: input.kind === "temporary" ? "assignment.temporary_created" : "assignment.authorized",
      entityType: "seller_assignment",
      entityId: assignment.id,
      data: { sellerId: input.sellerId, startsAt: assignment.startsAt, endsAt: assignment.endsAt, reason: input.reason },
    });
    return assignment;
  });
}

const revokeInput = z.object({ assignmentId: z.uuid(), reason: z.string().trim().min(2).max(500) });

export async function revokeAssignment(db: Db, ctx: StaffContext, rawInput: z.input<typeof revokeInput>) {
  requireAssigner(ctx);
  const input = parse(revokeInput, rawInput);
  return db.transaction(async (tx) => {
    const revoked = await revoke(tx, ctx, input.assignmentId, input.reason);
    if (!revoked) throw new DomainError("not_found", "Asignación no encontrada o ya revocada");
    await audit(tx, {
      merchantId: revoked.merchantId,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "assignment.revoked",
      entityType: "seller_assignment",
      entityId: revoked.id,
      data: { kind: revoked.kind, sellerId: revoked.sellerId, reason: input.reason },
    });
    return revoked;
  });
}

// El reemplazo temporal pasa a ser el titular (reasignación definitiva).
export async function makeTemporaryDefinitive(db: Db, ctx: StaffContext, rawInput: { assignmentId: string }) {
  requireAssigner(ctx);
  const { assignmentId } = parse(z.object({ assignmentId: z.uuid() }), rawInput);
  return db.transaction(async (tx) => {
    const [temp] = await tx
      .select()
      .from(sellerAssignments)
      .where(and(eq(sellerAssignments.id, assignmentId), eq(sellerAssignments.kind, "temporary"), assignmentIsCurrent));
    if (!temp) throw new DomainError("not_found", "Reemplazo temporal no vigente");
    await revoke(tx, ctx, temp.id, "Pasó a ser titular");
    return setTitular(tx, ctx, temp.merchantId, temp.sellerId, "Reasignación definitiva del reemplazo temporal");
  });
}

const bulkInput = z.object({
  fromSellerId: z.uuid(),
  toSellerId: z.uuid(),
  reason: z.string().trim().min(2).max(500),
});

// Pasa toda la cartera titular de un vendedor a otro.
export async function reassignPortfolio(db: Db, ctx: StaffContext, rawInput: z.input<typeof bulkInput>) {
  requireAssigner(ctx);
  const input = parse(bulkInput, rawInput);
  if (input.fromSellerId === input.toSellerId) throw new DomainError("invalid_input", "Elegí otro vendedor");
  return db.transaction(async (tx) => {
    await requireAssignableSeller(tx, input.toSellerId);
    const rows = await tx
      .select({ merchantId: sellerAssignments.merchantId })
      .from(sellerAssignments)
      .where(
        and(
          eq(sellerAssignments.sellerId, input.fromSellerId),
          eq(sellerAssignments.kind, "titular"),
          isNull(sellerAssignments.revokedAt),
        ),
      );
    for (const row of rows) await setTitular(tx, ctx, row.merchantId, input.toSellerId, input.reason);
    return rows.length;
  });
}

// Usado en la baja de un vendedor: revoca todas sus asignaciones vigentes y,
// si se indica, pasa sus titularidades a otro vendedor.
export async function revokeAllForSeller(tx: Tx, ctx: StaffContext, sellerId: string, reassignTo: string | null, reason: string) {
  const active = await tx
    .select()
    .from(sellerAssignments)
    .where(and(eq(sellerAssignments.sellerId, sellerId), isNull(sellerAssignments.revokedAt)));
  let reassigned = 0;
  for (const a of active) {
    if (a.kind === "titular" && reassignTo && reassignTo !== sellerId) {
      await setTitular(tx, ctx, a.merchantId, reassignTo, reason);
      reassigned++;
    } else {
      await revoke(tx, ctx, a.id, reason);
    }
  }
  return { revoked: active.length, reassigned };
}

