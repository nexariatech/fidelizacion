import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, Button } from "./ui";
import {
  billingPaymentStatusLabels,
  billingStatusLabels,
  commercialStatusLabels,
  contractStatusLabels,
  subscriptionStatusLabels,
  visitResultLabels,
  visitStatusLabels,
} from "@/lib/commercial-labels";

export function StatusBadge({ map, value }: { map: Record<string, { label: string; tone: "neutral" | "green" | "red" | "amber" }>; value: string | null | undefined }) {
  const item = value ? map[value] : undefined;
  return <Badge tone={item?.tone ?? "neutral"}>{item?.label ?? value ?? "—"}</Badge>;
}

export const CommercialStatus = ({ value }: { value: string }) => <StatusBadge map={commercialStatusLabels} value={value} />;
export const ContractStatus = ({ value }: { value: string }) => <StatusBadge map={contractStatusLabels} value={value} />;
export const BillingStatus = ({ value }: { value: string }) => <StatusBadge map={billingStatusLabels} value={value} />;
export const SubscriptionStatus = ({ value }: { value: string | null }) => <StatusBadge map={subscriptionStatusLabels} value={value} />;
export const BillingPaymentStatus = ({ value }: { value: string }) => <StatusBadge map={billingPaymentStatusLabels} value={value} />;
export const VisitResult = ({ value }: { value: string | null }) => <StatusBadge map={visitResultLabels} value={value} />;
export const VisitStatus = ({ value }: { value: string }) => <StatusBadge map={visitStatusLabels} value={value} />;

// Tabla simple con scroll horizontal en el celular.
export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: string }) {
  const rows = Array.isArray(children) ? children.flat().filter(Boolean) : children ? [children] : [];
  return (
    <div className="-mx-5 overflow-x-auto px-5">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead>
          <tr className="border-b border-neutral-200 text-xs uppercase tracking-wide text-neutral-500">
            {head.map((h, i) => (
              <th key={i} className="py-2 pr-3 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {rows.length > 0 ? (
            children
          ) : (
            <tr>
              <td colSpan={head.length} className="py-4 text-neutral-500">
                {empty ?? "Sin resultados."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Td({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <td className={`py-2 pr-3 align-top ${className}`}>{children}</td>;
}

// Filtros por query string (GET): se pueden compartir y exportar con la misma URL.
export function FilterBar({ children, exportHref }: { children: ReactNode; exportHref?: string }) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-3 rounded-2xl border border-neutral-200 bg-white p-4">
      {children}
      <Button type="submit" variant="secondary">
        Filtrar
      </Button>
      {exportHref && (
        <a href={exportHref} className="text-sm font-medium text-brand-700 hover:underline">
          Exportar CSV
        </a>
      )}
    </form>
  );
}

export function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-[140px] flex-1 space-y-1 sm:flex-none">
      <span className="text-xs font-medium text-neutral-600">{label}</span>
      {children}
    </label>
  );
}

export function Stat({ label, value, hint, href }: { label: string; value: ReactNode; hint?: ReactNode; href?: string }) {
  const body = (
    <div className="h-full rounded-2xl border border-neutral-200 bg-white p-4 transition-[transform,box-shadow] duration-300 ease-out-soft hover:-translate-y-0.5 hover:shadow-md">
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 font-num text-3xl">{value}</p>
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

// Barra horizontal simple para reportes (valor relativo al máximo).
export function Bar({ value, max, label }: { value: number; max: number; label?: ReactNode }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 rounded-full bg-neutral-100">
        <div className="h-2 origin-left animate-grow-x rounded-full bg-brand-500" style={{ width: `${width}%` }} />
      </div>
      <span className="w-12 text-right text-xs tabular-nums text-neutral-600">{label ?? value}</span>
    </div>
  );
}

export function Details({ summary, children, open }: { summary: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 transition-colors open:bg-white" open={open}>
      <summary className="cursor-pointer text-sm font-medium text-brand-700">{summary}</summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

export function Textarea(props: React.ComponentProps<"textarea">) {
  return (
    <textarea
      {...props}
      className={`w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] duration-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 ${props.className ?? ""}`}
    />
  );
}
