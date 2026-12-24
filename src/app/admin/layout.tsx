import { AppShell } from "@/components/app-shell";
import { SectionNav } from "@/components/section-nav";
import { hasPermission } from "@/server/auth/context";
import { requireAdminArea } from "@/server/auth/session";
import type { Permission } from "@/server/domain/permissions";

const sections: { href: string; label: string; permission: Permission; exact?: boolean }[] = [
  { href: "/admin", label: "Tablero", permission: "admin.dashboard", exact: true },
  { href: "/admin/comercios", label: "Comercios", permission: "admin.merchants" },
  { href: "/admin/qr", label: "Carteles QR", permission: "admin.merchants" },
  { href: "/admin/vendedores", label: "Vendedores", permission: "admin.sellers" },
  { href: "/admin/visitas", label: "Visitas", permission: "admin.visits" },
  { href: "/admin/contrataciones", label: "Contrataciones", permission: "admin.contracts" },
  { href: "/admin/cobranzas", label: "Cobranzas", permission: "admin.billing" },
  { href: "/admin/clientes", label: "Clientes", permission: "admin.customers" },
  { href: "/admin/reportes", label: "Reportes", permission: "admin.dashboard" },
  { href: "/admin/zonas", label: "Zonas", permission: "admin.sellers" },
  { href: "/admin/usuarios", label: "Usuarios y permisos", permission: "admin.users" },
  { href: "/admin/auditoria", label: "Auditoría", permission: "admin.audit" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAdminArea();
  return (
    <AppShell viewer={viewer}>
      <SectionNav items={sections.filter((s) => hasPermission(viewer.staff, s.permission))} />
      {children}
    </AppShell>
  );
}
