import { notFound } from "next/navigation";
import { CountUp } from "@/components/motion/count-up";
import { Badge, Card, Empty } from "@/components/ui";
import { formatDate, movementLabels } from "@/lib/format";
import { requireCustomer } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { customerMerchantDetail } from "@/server/services/queries";
import { isGoogleWalletEnabled } from "@/server/services/wallet";
import { GoogleWalletButton } from "./google-wallet-button";
import { RedeemReward } from "./redeem-reward";
import { disputePurchaseAction } from "@/app/actions/customer";

export default async function CustomerMerchantPage({ params }: { params: Promise<{ merchantId: string }> }) {
  const { merchantId } = await params;
  const viewer = await requireCustomer(`/cliente/${merchantId}`);
  const detail = await customerMerchantDetail(getDb(), viewer.customer.customerId, merchantId).catch((e) => {
    if (e instanceof DomainError) notFound();
    throw e;
  });

  // Próximo premio que todavía no alcanza: se muestra cuánto le falta.
  const next = detail.rewards.find((r) => r.pointsCost > detail.balance);
  const progress = next ? Math.min(100, Math.round((detail.balance / next.pointsCost) * 100)) : 100;

  return (
    <>
      <section className="relative overflow-hidden rounded-3xl bg-brand-500 p-6 text-tinta">
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-60 [background-image:radial-gradient(#1A141022_16%,transparent_17%)] [background-size:22px_22px]"
        />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl">{detail.merchant.name}</h1>
            <p className="text-sm font-medium text-tinta/75">{detail.program.name}</p>
          </div>
          <p className="sm:text-right">
            <span className="block font-num text-5xl leading-none">
              <CountUp value={detail.balance} />
            </span>
            <span className="text-sm font-semibold">puntos</span>
          </p>
        </div>
        {detail.rewards.length > 0 && (
          <div className="relative mt-5 rounded-2xl bg-white/90 p-3">
            <div className="h-3 overflow-hidden rounded-full bg-neutral-200">
              <div
                className="h-full origin-left animate-grow-x rounded-full bg-lima ring-2 ring-inset ring-tinta"
                style={{ width: `${Math.max(progress, 4)}%` }}
              />
            </div>
            <p className="mt-2 text-sm">
              {next ? (
                <>
                  Te faltan <strong>{(next.pointsCost - detail.balance).toLocaleString("es-AR")} pts</strong> para {next.name}.
                </>
              ) : (
                <strong>¡Ya puedes canjear cualquier recompensa!</strong>
              )}
            </p>
          </div>
        )}
      </section>

      {detail.merchant.googleReviewsUrl && (
        <a
          href={detail.merchant.googleReviewsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="block rounded-2xl border border-neutral-200 bg-white p-4 text-center text-sm font-semibold text-brand-700 hover:bg-neutral-50"
        >
          Dejanos tu reseña en Google
        </a>
      )}

      {isGoogleWalletEnabled() && <GoogleWalletButton merchantId={merchantId} />}

      <Card title="Recompensas">
        {detail.rewards.length === 0 ? (
          <Empty>Este comercio todavía no tiene recompensas.</Empty>
        ) : (
          <ul className="stagger space-y-3">
            {detail.rewards.map((r) => (
              <li
                key={r.id}
                className={`rounded-2xl border p-4 transition-[transform,box-shadow] duration-300 ease-out-soft hover:-translate-y-0.5 hover:shadow-md ${
                  detail.balance >= r.pointsCost ? "border-brand-200 bg-brand-50/60" : "border-neutral-200"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{r.name}</p>
                    {r.description && <p className="text-sm text-neutral-500">{r.description}</p>}
                  </div>
                  <Badge tone={detail.balance >= r.pointsCost ? "lima" : "neutral"}>{r.pointsCost} pts</Badge>
                </div>
                {detail.balance >= r.pointsCost && detail.program.active && (
                  <RedeemReward rewardId={r.id} branches={detail.branches} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Movimientos">
        {detail.movements.length === 0 ? (
          <Empty>Sin movimientos.</Empty>
        ) : (
          <table className="w-full text-sm">
            <tbody className="divide-y divide-neutral-100">
              {detail.movements.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 text-neutral-500">{formatDate(m.createdAt)}</td>
                  <td className="py-2">
                    {movementLabels[m.type]}
                    {m.branchName && ` · ${m.branchName}`}
                    {m.purchaseId && m.disputedAt && m.purchaseStatus !== "voided" && (
                      <span className="ml-2">
                        <Badge tone="amber">avisaste que no la reconoces</Badge>
                      </span>
                    )}
                    {m.purchaseId && m.type === "purchase" && !m.disputedAt && m.purchaseStatus !== "voided" && (
                      <form action={disputePurchaseAction} className="inline">
                        <input type="hidden" name="purchaseId" value={m.purchaseId} />
                        <input type="hidden" name="merchantId" value={merchantId} />
                        <button className="ml-2 text-xs text-neutral-500 underline hover:text-red-700">No reconozco esta compra</button>
                      </form>
                    )}
                  </td>
                  <td className="py-2 text-right">
                    <span
                      className={`inline-block rounded-lg px-2 py-0.5 font-num text-sm ${
                        m.points > 0 ? "bg-lima-soft text-green-800" : "bg-neutral-100 text-neutral-700"
                      }`}
                    >
                      {m.points > 0 ? "+" : "−"}
                      {Math.abs(m.points)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
