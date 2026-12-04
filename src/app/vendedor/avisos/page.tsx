import Link from "next/link";
import { markNotificationsReadAction } from "@/app/actions/commercial";
import { Badge, Button, Card, Empty } from "@/components/ui";
import { formatDateTimeAr } from "@/lib/format";
import { requireSellerArea } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listNotifications } from "@/server/services/commercial/notifications";

export default async function Notifications() {
  const { staff } = await requireSellerArea();
  const items = await listNotifications(getDb(), staff);
  const unread = items.filter((n) => !n.readAt).length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Avisos</h1>
        {unread > 0 && (
          <form action={markNotificationsReadAction}>
            <Button variant="secondary">Marcar todo como leído</Button>
          </form>
        )}
      </div>
      <Card>
        {items.length === 0 ? (
          <Empty>No tenés avisos.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {items.map((n) => {
              const body = (
                <div className="space-y-1 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {!n.readAt && <Badge tone="amber">Nuevo</Badge>}
                    <span className="font-medium">{n.title}</span>
                  </div>
                  {n.body && <p className="text-sm text-neutral-600">{n.body}</p>}
                  <p className="text-xs text-neutral-400">{formatDateTimeAr(n.createdAt)}</p>
                </div>
              );
              return <li key={n.id}>{n.link ? <Link href={n.link} className="block hover:bg-neutral-50">{body}</Link> : body}</li>;
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
