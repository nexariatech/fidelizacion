import Link from "next/link";
import { CountUp } from "@/components/motion/count-up";
import { Card, Empty } from "@/components/ui";
import { requireCustomer } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { customerOverview } from "@/server/services/queries";
import { formatDni } from "@/server/domain/dni";

export default async function CustomerHome({ searchParams }: { searchParams: Promise<{ comercio?: string }> }) {
  const { comercio } = await searchParams;
  const viewer = await requireCustomer();
  const { customer, memberships } = await customerOverview(getDb(), viewer.customer.customerId);

  return (
    <>
      {comercio === "no-encontrado" && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Ese comercio no existe o su programa está pausado.
        </p>
      )}
      <div className="stagger grid gap-6 md:grid-cols-[300px_1fr]">
        <section className="relative overflow-hidden rounded-2xl bg-tinta p-5 text-center text-white">
          <div
            aria-hidden="true"
            className="absolute -right-12 -top-12 h-24 w-24 rotate-12 rounded-[1.75rem] bg-brand-500 [background-image:radial-gradient(#1A141033_16%,transparent_17%)] [background-size:18px_18px]"
          />
          <div className="relative space-y-3">
            <h2 className="text-left text-lg">Para sumar puntos</h2>
            <p className="text-sm text-white/70">Dile tu DNI en la caja:</p>
            <p className="font-num text-4xl text-lima">{customer.dni ? formatDni(customer.dni) : "—"}</p>
            <p className="text-xs text-white/60">
              Para canjear, entra al comercio y genera el código de la recompensa: solo vale en ese comercio.
            </p>
          </div>
        </section>

        <Card title={`Hola, ${customer.fullName}`}>
          {memberships.length === 0 ? (
            <Empty>Todavía no sumaste puntos. Di tu DNI en la caja de un comercio adherido.</Empty>
          ) : (
            <ul className="stagger -mx-2 space-y-1">
              {memberships.map((m) => (
                <li key={m.merchantId}>
                  <Link
                    href={`/cliente/${m.merchantId}`}
                    className="group flex items-center justify-between rounded-xl px-2 py-3 transition-colors hover:bg-brand-50"
                  >
                    <span>
                      <span className="block font-medium">{m.merchantName}</span>
                      <span className="text-xs text-neutral-500">{m.programName}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="font-num text-2xl">
                        <CountUp value={m.balance} />
                      </span>
                      <span className="text-sm text-neutral-500">pts</span>
                      <span aria-hidden="true" className="text-brand-600 transition-transform duration-300 ease-spring group-hover:translate-x-1">
                        →
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
