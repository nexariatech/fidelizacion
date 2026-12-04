import Link from "next/link";
import { signOut } from "@/app/actions/auth";
import { hasAnyAdminPermission, type Viewer } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { unreadNotificationCount } from "@/server/services/commercial/notifications";

export async function AppHeader({ viewer }: { viewer: Viewer }) {
  const staff = viewer.staff;
  const isStaff = staff !== null;
  const isSeller = staff?.platformRole === "seller" || staff?.platformRole === "admin";
  const isAdmin = hasAnyAdminPermission(staff);
  const hasMerchants = (staff?.assignments.length ?? 0) > 0 || staff?.platformRole === "none";
  const unread = isSeller && staff ? await unreadNotificationCount(getDb(), staff) : 0;
  const link = "text-neutral-700 hover:text-indigo-700";
  return (
    <header className="border-b border-neutral-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <Link href="/inicio" className="font-semibold text-indigo-700">
          1puntomás
        </Link>
        <nav className="flex flex-wrap items-center gap-4 text-sm">
          {!isStaff && (
            <>
              <Link href="/cliente" className={link}>
                Mis puntos
              </Link>
              <Link href="/cliente/perfil" className={link}>
                Mis datos
              </Link>
            </>
          )}
          {isStaff && hasMerchants && (
            <Link href="/comercio" className={link}>
              Comercio
            </Link>
          )}
          {isSeller && (
            <Link href="/vendedor" className={link}>
              Vendedor
            </Link>
          )}
          {isAdmin && (
            <Link href="/admin" className={link}>
              Admin
            </Link>
          )}
          {isSeller && (
            <Link href="/vendedor/avisos" className={`${link} relative`} aria-label={`Avisos${unread ? `: ${unread} sin leer` : ""}`}>
              Avisos
              {unread > 0 && (
                <span className="ml-1 rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>
              )}
            </Link>
          )}
          <form action={signOut}>
            <button className="text-neutral-500 hover:text-neutral-900">Salir</button>
          </form>
        </nav>
      </div>
    </header>
  );
}
