import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db/client";
import { customers, sellerGoals, sellerZones, staffInvitations, staffUsers, visits, zones } from "../../db/schema";
import { hasPermission, type StaffContext } from "../../auth/context";
import { findAuthUserIdByEmail } from "../../auth/identity";
import { DomainError } from "../../domain/errors";
import { allPermissions, isPermission } from "../../domain/permissions";
import { parse } from "../../domain/validation";
import { audit } from "../audit";
import { requireAssignableSeller } from "./access";
import { revokeAllForSeller } from "./assignments";

// Vendedores: admin.sellers. Administradores y permisos: admin.users.
function requireCanManageRole(ctx: StaffContext, role: "none" | "seller" | "admin") {
  if (hasPermission(ctx, "admin.users")) return;
  if (role === "seller" && hasPermission(ctx, "admin.sellers")) return;
  throw new DomainError("forbidden");
}

const inviteInput = z.object({
  email: z.email().transform((e) => e.trim().toLowerCase()),
  fullName: z.string().trim().min(2).max(120),
  phone: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((v) => v || null),
  role: z.enum(["seller", "admin"]),
});

// Alta de vendedor o administrador. Si la persona ya tiene cuenta de personal,
// se le asigna el rol en el momento; si no, queda invitada y la cuenta se crea
// la primera vez que entra con ese email (Google o link).
export async function inviteStaff(db: Db, ctx: StaffContext, rawInput: z.input<typeof inviteInput>) {
  const input = parse(inviteInput, rawInput);
  requireCanManageRole(ctx, input.role);
  return db.transaction(async (tx) => {
    const authUserId = await findAuthUserIdByEmail(tx, input.email);
    const [customer] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(authUserId ? eq(customers.authUserId, authUserId) : eq(customers.email, input.email));
    if (customer) throw new DomainError("account_type_conflict", "Ese email es de una cuenta de cliente. Usá otro email.");

    const [existing] = await tx.select().from(staffUsers).where(eq(staffUsers.email, input.email));
    if (existing) {
      if (existing.platformRole !== "none") throw new DomainError("invalid_input", "Ese usuario ya es vendedor o administrador.");
      const [updated] = await tx
        .update(staffUsers)
        .set({ platformRole: input.role, fullName: input.fullName, phone: input.phone ?? existing.phone, active: true })
        .where(eq(staffUsers.id, existing.id))
        .returning();
      await audit(tx, {
        merchantId: null,
        actorType: "staff",
        actorId: ctx.staffUserId,
        action: "staff.role_changed",
        entityType: "staff_user",
        entityId: existing.id,
        data: { before: existing.platformRole, after: input.role },
      });
      return { kind: "existing" as const, user: updated };
    }
    const [invitation] = await tx
      .insert(staffInvitations)
      .values({ email: input.email, fullName: input.fullName, phone: input.phone, platformRole: input.role, invitedBy: ctx.staffUserId })
      .onConflictDoUpdate({
        target: staffInvitations.email,
        set: { fullName: input.fullName, phone: input.phone, platformRole: input.role, invitedBy: ctx.staffUserId, acceptedAt: null },
      })
      .returning();
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "staff.invited",
      entityType: "staff_invitation",
      entityId: invitation.id,
      data: { email: input.email, role: input.role },
    });
    return { kind: "invited" as const, invitation };
  });
}

export async function cancelInvitation(db: Db, ctx: StaffContext, invitationId: string) {
  return db.transaction(async (tx) => {
    const [invitation] = await tx.select().from(staffInvitations).where(eq(staffInvitations.id, invitationId));
    if (!invitation || invitation.acceptedAt) throw new DomainError("not_found");
    requireCanManageRole(ctx, invitation.platformRole);
    await tx.delete(staffInvitations).where(eq(staffInvitations.id, invitationId));
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "staff.invitation_cancelled",
      entityType: "staff_invitation",
      entityId: invitationId,
      data: { email: invitation.email },
    });
  });
}

const updateUserInput = z.object({
  staffUserId: z.uuid(),
  fullName: z.string().trim().min(2).max(120),
  phone: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((v) => v || null),
  platformRole: z.enum(["none", "seller", "admin"]).optional(),
  // null = los permisos por defecto del rol.
  permissions: z.array(z.string()).nullish(),
});

export async function updateStaffUser(db: Db, ctx: StaffContext, rawInput: z.input<typeof updateUserInput>) {
  const input = parse(updateUserInput, rawInput);
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(staffUsers).where(eq(staffUsers.id, input.staffUserId)).for("update");
    if (!user) throw new DomainError("not_found");
    const changesRoleOrPerms = input.platformRole !== undefined || input.permissions !== undefined;
    if (changesRoleOrPerms && !hasPermission(ctx, "admin.users")) throw new DomainError("forbidden");
    if (!changesRoleOrPerms) requireCanManageRole(ctx, user.platformRole);
    if (changesRoleOrPerms && user.id === ctx.staffUserId) {
      throw new DomainError("forbidden", "No podés cambiar tu propio rol ni tus permisos.");
    }
    const permissions =
      input.permissions === undefined ? user.permissions : input.permissions === null ? null : input.permissions.filter(isPermission);
    if (permissions && permissions.some((p) => !allPermissions.includes(p as never))) throw new DomainError("invalid_input");
    const values = {
      fullName: input.fullName,
      phone: input.phone,
      platformRole: input.platformRole ?? user.platformRole,
      permissions,
    };
    const [updated] = await tx.update(staffUsers).set(values).where(eq(staffUsers.id, user.id)).returning();
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: changesRoleOrPerms ? "staff.permissions_changed" : "staff.updated",
      entityType: "staff_user",
      entityId: user.id,
      data: {
        before: { fullName: user.fullName, phone: user.phone, platformRole: user.platformRole, permissions: user.permissions },
        after: values,
      },
    });
    return updated;
  });
}

const deactivateInput = z.object({
  staffUserId: z.uuid(),
  reason: z.string().trim().min(2).max(500),
  reassignToSellerId: z.uuid().nullish(),
});

// Baja: pierde el acceso en la request siguiente (el contexto se lee de la base
// en cada request), se revocan sus asignaciones y, si se indica, su cartera y
// sus visitas pendientes pasan a otro vendedor. El historial no se toca.
export async function deactivateStaffUser(db: Db, ctx: StaffContext, rawInput: z.input<typeof deactivateInput>) {
  const input = parse(deactivateInput, rawInput);
  if (input.staffUserId === ctx.staffUserId) throw new DomainError("forbidden", "No podés darte de baja a vos mismo.");
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(staffUsers).where(eq(staffUsers.id, input.staffUserId)).for("update");
    if (!user) throw new DomainError("not_found");
    requireCanManageRole(ctx, user.platformRole === "admin" ? "admin" : "seller");
    if (!user.active) throw new DomainError("invalid_input", "Ya estaba dado de baja.");
    const reassignTo = input.reassignToSellerId ?? null;
    if (reassignTo) await requireAssignableSeller(tx, reassignTo);

    await tx
      .update(staffUsers)
      .set({ active: false, deactivatedAt: new Date(), deactivatedBy: ctx.staffUserId })
      .where(eq(staffUsers.id, user.id));
    const result = await revokeAllForSeller(tx, ctx, user.id, reassignTo, `Baja de ${user.fullName}: ${input.reason}`);
    let movedVisits = 0;
    if (reassignTo) {
      const moved = await tx
        .update(visits)
        .set({ sellerId: reassignTo, updatedAt: new Date() })
        .where(and(eq(visits.sellerId, user.id), eq(visits.status, "scheduled")))
        .returning({ id: visits.id });
      movedVisits = moved.length;
    }
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "staff.deactivated",
      entityType: "staff_user",
      entityId: user.id,
      data: { reason: input.reason, reassignTo, ...result, movedVisits },
    });
    return { ...result, movedVisits };
  });
}

export async function reactivateStaffUser(db: Db, ctx: StaffContext, staffUserId: string) {
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(staffUsers).where(eq(staffUsers.id, staffUserId)).for("update");
    if (!user) throw new DomainError("not_found");
    requireCanManageRole(ctx, user.platformRole === "admin" ? "admin" : "seller");
    if (user.active) return user;
    const [updated] = await tx
      .update(staffUsers)
      .set({ active: true, deactivatedAt: null, deactivatedBy: null })
      .where(eq(staffUsers.id, user.id))
      .returning();
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "staff.reactivated",
      entityType: "staff_user",
      entityId: user.id,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Zonas
// ---------------------------------------------------------------------------

const zoneInput = z.object({
  zoneId: z.uuid().nullish(),
  name: z.string().trim().min(2).max(80),
  description: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => v || null),
  active: z.boolean().default(true),
});

export async function saveZone(db: Db, ctx: StaffContext, rawInput: z.input<typeof zoneInput>) {
  if (!hasPermission(ctx, "admin.sellers")) throw new DomainError("forbidden");
  const input = parse(zoneInput, rawInput);
  return db.transaction(async (tx) => {
    const values = { name: input.name, description: input.description, active: input.active };
    const [zone] = input.zoneId
      ? await tx.update(zones).set(values).where(eq(zones.id, input.zoneId)).returning()
      : await tx.insert(zones).values(values).onConflictDoNothing().returning();
    if (!zone) throw new DomainError("invalid_input", "Ya existe una zona con ese nombre.");
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: input.zoneId ? "zone.updated" : "zone.created",
      entityType: "zone",
      entityId: zone.id,
      data: values,
    });
    return zone;
  });
}

export async function setSellerZones(db: Db, ctx: StaffContext, rawInput: { sellerId: string; zoneIds: string[] }) {
  if (!hasPermission(ctx, "admin.sellers")) throw new DomainError("forbidden");
  const input = parse(z.object({ sellerId: z.uuid(), zoneIds: z.array(z.uuid()) }), rawInput);
  return db.transaction(async (tx) => {
    await requireAssignableSeller(tx, input.sellerId);
    const before = await tx.select({ zoneId: sellerZones.zoneId }).from(sellerZones).where(eq(sellerZones.sellerId, input.sellerId));
    await tx.delete(sellerZones).where(eq(sellerZones.sellerId, input.sellerId));
    if (input.zoneIds.length > 0) {
      const valid = await tx.select({ id: zones.id }).from(zones).where(inArray(zones.id, input.zoneIds));
      if (valid.length > 0) await tx.insert(sellerZones).values(valid.map((z) => ({ sellerId: input.sellerId, zoneId: z.id })));
    }
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "seller.zones_changed",
      entityType: "staff_user",
      entityId: input.sellerId,
      data: { before: before.map((b) => b.zoneId), after: input.zoneIds },
    });
  });
}

// ---------------------------------------------------------------------------
// Objetivos comerciales
// ---------------------------------------------------------------------------

const goalInput = z
  .object({
    sellerId: z.uuid(),
    periodStart: z.iso.date(),
    periodEnd: z.iso.date(),
    targetContracts: z.number().int().min(0).max(10_000),
    targetVisits: z.number().int().min(0).max(100_000),
    notes: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((v) => v || null),
  })
  .refine((v) => v.periodEnd >= v.periodStart, "El fin debe ser posterior al inicio");

export async function saveSellerGoal(db: Db, ctx: StaffContext, rawInput: z.input<typeof goalInput>) {
  if (!hasPermission(ctx, "admin.sellers")) throw new DomainError("forbidden");
  const input = parse(goalInput, rawInput);
  return db.transaction(async (tx) => {
    await requireAssignableSeller(tx, input.sellerId);
    const [goal] = await tx
      .insert(sellerGoals)
      .values({ ...input, createdBy: ctx.staffUserId })
      .onConflictDoUpdate({
        target: [sellerGoals.sellerId, sellerGoals.periodStart, sellerGoals.periodEnd],
        set: { targetContracts: input.targetContracts, targetVisits: input.targetVisits, notes: input.notes },
      })
      .returning();
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "seller.goal_saved",
      entityType: "seller_goal",
      entityId: goal.id,
      data: input,
    });
    return goal;
  });
}

export async function deleteSellerGoal(db: Db, ctx: StaffContext, goalId: string) {
  if (!hasPermission(ctx, "admin.sellers")) throw new DomainError("forbidden");
  return db.transaction(async (tx) => {
    const [goal] = await tx.delete(sellerGoals).where(eq(sellerGoals.id, goalId)).returning();
    if (!goal) throw new DomainError("not_found");
    await audit(tx, {
      merchantId: null,
      actorType: "staff",
      actorId: ctx.staffUserId,
      action: "seller.goal_deleted",
      entityType: "seller_goal",
      entityId: goal.id,
      data: goal,
    });
  });
}

