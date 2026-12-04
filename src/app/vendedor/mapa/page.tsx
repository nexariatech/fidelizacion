import { MerchantMap, statusColors } from "@/components/merchant-map";
import { Card, Empty } from "@/components/ui";
import { commercialStatusLabels, visitPurposeLabels } from "@/lib/commercial-labels";
import { formatWhen } from "@/lib/format";
import { requireSellerArea } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { sellerPortfolio } from "@/server/services/commercial/queries";

export default async function SellerMap() {
  const { staff } = await requireSellerArea();
  const rows = await sellerPortfolio(getDb(), staff);
  const located = rows.filter((r) => r.lat != null && r.lng != null);
  const missing = rows.length - located.length;
  return (
    <>
      <h1 className="text-2xl font-semibold">Mapa de mi cartera</h1>
      <MerchantMap
        showMe
        height={480}
        markers={located.map((r) => ({
          id: r.id,
          name: r.name,
          lat: r.lat!,
          lng: r.lng!,
          href: `/vendedor/comercios/${r.id}`,
          color: statusColors[r.commercialStatus],
          subtitle: r.nextVisit
            ? `Próxima visita: ${formatWhen(r.nextVisit.scheduledFor)} · ${visitPurposeLabels[r.nextVisit.purpose]}`
            : commercialStatusLabels[r.commercialStatus]?.label,
        }))}
      />
      <Card>
        <div className="flex flex-wrap gap-3 text-xs">
          {Object.entries(commercialStatusLabels).map(([k, v]) => (
            <span key={k} className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full" style={{ background: statusColors[k] }} /> {v.label}
            </span>
          ))}
          <span className="flex items-center gap-1">
            <span className="inline-block h-3 w-3 rounded-full bg-green-600" /> Vos
          </span>
        </div>
        {missing > 0 && <Empty>{missing} comercio(s) sin ubicación: cargala desde su ficha con &quot;Usar mi ubicación&quot;.</Empty>}
      </Card>
    </>
  );
}
