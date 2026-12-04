import Link from "next/link";
import { Bar, Stat } from "@/components/commercial";
import { ButtonLink, Card, Empty } from "@/components/ui";
import { visitPurposeLabels } from "@/lib/commercial-labels";
import { formatDayAr, formatWhen } from "@/lib/format";
import { requireSellerArea } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { sellerHome } from "@/server/services/commercial/queries";

type Visit = Awaited<ReturnType<typeof sellerHome>>["today"][number];

function VisitList({ visits, empty }: { visits: Visit[]; empty: string }) {
  if (visits.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y divide-neutral-100">
      {visits.map((v) => (
        <li key={v.id}>
          <Link href={`/vendedor/comercios/${v.merchantId}`} className="block py-3 hover:text-brand-700">
            <span className="font-medium">{v.merchantName}</span>
            <span className="block text-sm text-neutral-500">
              {formatWhen(v.scheduledFor)} · {visitPurposeLabels[v.purpose]}
              {v.address ? ` · ${v.address}` : ""}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default async function SellerHome() {
  const { staff, fullName } = await requireSellerArea();
  const home = await sellerHome(getDb(), staff);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Hola, {staff.fullName || fullName}</h1>
        <ButtonLink href="/vendedor/comercios/nuevo">Nuevo comercio</ButtonLink>
      </div>
      <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Visitas hoy" value={home.today.length} />
        <Stat label="Vencidas" value={home.overdue.length} />
        <Stat label="Mi cartera" value={home.portfolioCount} href="/vendedor/comercios" />
        <Stat label="Contrataciones a validar" value={home.contractStats?.pending ?? 0} href="/vendedor/contrataciones" />
      </div>
      {home.overdue.length > 0 && (
        <Card title="Visitas vencidas">
          <VisitList visits={home.overdue} empty="" />
        </Card>
      )}
      <Card title="Hoy">
        <VisitList visits={home.today} empty="No tenés visitas programadas para hoy." />
      </Card>
      <Card title="Próximos 7 días">
        <VisitList visits={home.upcoming} empty="Nada programado." />
      </Card>
      {home.goals.length > 0 && (
        <Card title="Mis objetivos">
          <ul className="space-y-4">
            {home.goals.map((g) => (
              <li key={g.id} className="space-y-2 text-sm">
                <p className="text-neutral-500">
                  {formatDayAr(g.periodStart)} al {formatDayAr(g.periodEnd)}
                </p>
                {g.targetContracts > 0 && (
                  <div>
                    <p>Contrataciones</p>
                    <Bar value={g.doneContracts} max={g.targetContracts} label={`${g.doneContracts}/${g.targetContracts}`} />
                  </div>
                )}
                {g.targetVisits > 0 && (
                  <div>
                    <p>Visitas</p>
                    <Bar value={g.doneVisits} max={g.targetVisits} label={`${g.doneVisits}/${g.targetVisits}`} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
