import { AppShell } from "@/components/app-shell";
import { SectionNav } from "@/components/section-nav";
import { requireSellerArea } from "@/server/auth/session";

export default async function SellerLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireSellerArea();
  return (
    <AppShell viewer={viewer}>
      <SectionNav
        items={[
          { href: "/vendedor", label: "Agenda", exact: true },
          { href: "/vendedor/comercios", label: "Mis comercios" },
          { href: "/vendedor/mapa", label: "Mapa" },
          { href: "/vendedor/contrataciones", label: "Contrataciones" },
          { href: "/vendedor/avisos", label: "Avisos" },
        ]}
      />
      {children}
    </AppShell>
  );
}
