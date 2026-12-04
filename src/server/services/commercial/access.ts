import { and, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import { merchants, sellerAssignments, staffUsers, visits } from "../../db/schema";
import { hasPermission, type StaffContext } from "../../auth/context";
import { DomainError } from "../../domain/errors";
import type { Permission } from "../../domain/permissions";

// Asignación vigente: no revocada, ya empezó y no venció.
export const assignmentIsCurrent = and(
  isNull(sellerAssignments.revokedAt),
  lte(sellerAssignments.startsAt, sql`now()`),
  or(isNull(sellerAssignments.endsAt), gt(sellerAssignments.endsAt, sql`now()`)),
);

export type MerchantAccess = "admin" | "titular" | "temporary" | "authorized" | "visit";

// Cómo puede operar este usuario sobre el comercio, o null si no puede.
// - admin.merchants: todo.
// - vendedor titular, temporal vigente o autorizado vigente: su cartera.
// - vendedor con una visita pendiente asignada en ese comercio: ver la ficha y
//   registrar esa visita (el admin puede asignar visitas fuera de cartera).
// adminPermissions: permisos que dan acceso total (por defecto admin.merchants;
// visitas y contrataciones suman el suyo).
export async function merchantAccess(
  db: DbOrTx,
  ctx: StaffContext,
  merchantId: string,
  adminPermissions: Permission[] = ["admin.merchants"],
): Promise<MerchantAccess | null> {
  if (!ctx.active) return null;
  if (adminPermissions.some((p) => hasPermission(ctx, p))) return "admin";
  if (ctx.platformRole === "none") return null;
  const rows = await db
    .select({ kind: sellerAssignments.kind })
    .from(sellerAssignments)
    .where(and(eq(sellerAssignments.merchantId, merchantId), eq(sellerAssignments.sellerId, ctx.staffUserId), assignmentIsCurrent));
  const kinds = rows.map((r) => r.kind);
  if (kinds.includes("titular")) return "titular";
  if (kinds.includes("temporary")) return "temporary";
  if (kinds.includes("authorized")) return "authorized";
  const [visit] = await db
    .select({ id: visits.id })
    .from(visits)
    .where(and(eq(visits.merchantId, merchantId), eq(visits.sellerId, ctx.staffUserId), eq(visits.status, "scheduled")))
    .limit(1);
  return visit ? "visit" : null;
}

// Exige acceso al comercio y, para un vendedor, el permiso de la acción.
// Responde not_found (no forbidden) para no revelar comercios ajenos.
export async function requireMerchantAccess(
  db: DbOrTx,
  ctx: StaffContext,
  merchantId: string,
  permission?: Permission,
  opts: { allowVisitOnly?: boolean; adminPermission?: Permission } = {},
) {
  const adminPermissions: Permission[] = ["admin.merchants", ...(opts.adminPermission ? [opts.adminPermission] : [])];
  const access = await merchantAccess(db, ctx, merchantId, adminPermissions);
  if (!access) throw new DomainError("not_found", "Comercio no encontrado");
  if (access === "visit" && !opts.allowVisitOnly) throw new DomainError("forbidden");
  if (access !== "admin" && permission && !hasPermission(ctx, permission)) throw new DomainError("forbidden");
  const [merchant] = await db.select().from(merchants).where(eq(merchants.id, merchantId));
  if (!merchant) throw new DomainError("not_found", "Comercio no encontrado");
  return { access, merchant };
}

// Ids de los comercios de la cartera vigente del vendedor.
export async function sellerMerchantIds(db: DbOrTx, sellerId: string) {
  const rows = await db
    .selectDistinct({ merchantId: sellerAssignments.merchantId })
    .from(sellerAssignments)
    .where(and(eq(sellerAssignments.sellerId, sellerId), assignmentIsCurrent));
  return rows.map((r) => r.merchantId);
}

// Vendedor activo (o admin) al que se le puede asignar trabajo comercial.
export async function requireAssignableSeller(db: DbOrTx, sellerId: string) {
  const [seller] = await db.select().from(staffUsers).where(eq(staffUsers.id, sellerId));
  if (!seller || (seller.platformRole !== "seller" && seller.platformRole !== "admin")) {
    throw new DomainError("not_found", "Vendedor no encontrado");
  }
  if (!seller.active) throw new DomainError("seller_inactive");
  return seller;
}

export async function currentTitulars(db: DbOrTx, merchantIds: string[]) {
  if (merchantIds.length === 0) return new Map<string, { sellerId: string; sellerName: string }>();
  const rows = await db
    .select({ merchantId: sellerAssignments.merchantId, sellerId: staffUsers.id, sellerName: staffUsers.fullName })
    .from(sellerAssignments)
    .innerJoin(staffUsers, eq(staffUsers.id, sellerAssignments.sellerId))
    .where(and(inArray(sellerAssignments.merchantId, merchantIds), eq(sellerAssignments.kind, "titular"), isNull(sellerAssignments.revokedAt)));
  return new Map(rows.map((r) => [r.merchantId, { sellerId: r.sellerId, sellerName: r.sellerName }]));
}
