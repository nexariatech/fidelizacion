import { and, count, desc, eq, isNull } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import { staffNotifications, staffUsers } from "../../db/schema";
import type { StaffContext } from "../../auth/context";

export type NotificationInput = { type: string; title: string; body?: string | null; link?: string | null };

// Avisos dentro de la app. Se escriben en la misma transacción que el cambio
// que los origina; el destinatario los ve en su panel y en el contador del menú.
export async function notifyStaff(db: DbOrTx, recipientIds: (string | null | undefined)[], notification: NotificationInput) {
  const ids = [...new Set(recipientIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  await db.insert(staffNotifications).values(
    ids.map((recipientId) => ({
      recipientId,
      type: notification.type,
      title: notification.title,
      body: notification.body ?? null,
      link: notification.link ?? null,
    })),
  );
}

export async function notifyAdmins(db: DbOrTx, notification: NotificationInput, except?: string) {
  const admins = await db
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(and(eq(staffUsers.platformRole, "admin"), eq(staffUsers.active, true)));
  await notifyStaff(
    db,
    admins.map((a) => a.id).filter((id) => id !== except),
    notification,
  );
}

export async function listNotifications(db: DbOrTx, ctx: StaffContext, limit = 50) {
  return db
    .select()
    .from(staffNotifications)
    .where(eq(staffNotifications.recipientId, ctx.staffUserId))
    .orderBy(desc(staffNotifications.createdAt))
    .limit(limit);
}

export async function unreadNotificationCount(db: DbOrTx, ctx: StaffContext) {
  const [row] = await db
    .select({ n: count() })
    .from(staffNotifications)
    .where(and(eq(staffNotifications.recipientId, ctx.staffUserId), isNull(staffNotifications.readAt)));
  return row?.n ?? 0;
}

export async function markNotificationsRead(db: DbOrTx, ctx: StaffContext) {
  await db
    .update(staffNotifications)
    .set({ readAt: new Date() })
    .where(and(eq(staffNotifications.recipientId, ctx.staffUserId), isNull(staffNotifications.readAt)));
}
