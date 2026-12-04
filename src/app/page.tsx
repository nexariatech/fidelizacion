import Link from "next/link";
import { redirect } from "next/navigation";
import { Backdrop } from "@/components/backdrop";
import { Logo } from "@/components/logo";
import { ButtonLink } from "@/components/ui";
import { getViewer } from "@/server/auth/session";

export default async function Home() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && (await getViewer())) redirect("/inicio");
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-12">
      <Backdrop />
      <div className="relative max-w-md space-y-7 text-center">
        <div className="flex animate-enter justify-center">
          <Logo size="lg" />
        </div>
        <h1 className="animate-enter text-4xl leading-[1.05] [animation-delay:80ms] sm:text-5xl">
          Cada compra te deja <span className="text-brand-600">un punto más</span>.
        </h1>
        <p className="animate-enter text-lg text-neutral-600 [animation-delay:160ms]">
          Di tu DNI en la caja, suma puntos y canjéalos por premios en los comercios adheridos. Sin tarjetas ni apps que
          instalar.
        </p>
        <div className="flex animate-enter flex-wrap justify-center gap-3 [animation-delay:240ms]">
          <ButtonLink href="/registro" className="min-h-12 px-6 text-base">
            Crear cuenta
          </ButtonLink>
          <ButtonLink href="/login" variant="secondary" className="min-h-12 px-6 text-base">
            Iniciar sesión
          </ButtonLink>
        </div>
        <Link
          href="/registro/comercio"
          className="block animate-enter text-sm font-semibold text-brand-700 underline-offset-4 [animation-delay:320ms] hover:underline"
        >
          ¿Tienes un comercio? Regístralo
        </Link>
      </div>
    </main>
  );
}
