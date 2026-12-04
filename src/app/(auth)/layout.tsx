import Link from "next/link";
import { Backdrop } from "@/components/backdrop";
import { Logo } from "@/components/logo";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-12">
      <Backdrop />
      <div className="relative w-full max-w-sm animate-enter space-y-6">
        <Link href="/" className="flex justify-center" aria-label="1puntomás, inicio">
          <Logo size="lg" />
        </Link>
        {children}
      </div>
    </main>
  );
}
