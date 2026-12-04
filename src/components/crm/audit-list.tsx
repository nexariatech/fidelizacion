import { Empty } from "@/components/ui";
import { actionLabel } from "@/lib/audit-labels";
import { formatDateTimeAr } from "@/lib/format";

type Entry = {
  id: string;
  createdAt: Date;
  action: string;
  actorName: string | null;
  actorType: string;
  merchantName?: string | null;
  data: unknown;
};

// Historial de operaciones: quién, cuándo, qué y los datos afectados.
export function AuditList({ entries, showMerchant = false }: { entries: Entry[]; showMerchant?: boolean }) {
  if (entries.length === 0) return <Empty>Sin registros.</Empty>;
  return (
    <ul className="divide-y divide-neutral-100 text-sm">
      {entries.map((e) => (
        <li key={e.id} className="py-2">
          <div className="flex flex-wrap gap-x-2">
            <span className="text-neutral-500">{formatDateTimeAr(e.createdAt)}</span>
            <span className="font-medium">{actionLabel(e.action)}</span>
            {showMerchant && e.merchantName && <span className="text-neutral-600">· {e.merchantName}</span>}
            <span className="text-neutral-500">· {e.actorName ?? (e.actorType === "customer" ? "Cliente" : e.actorType === "system" ? "Sistema" : "—")}</span>
          </div>
          {e.data != null && Object.keys(e.data as object).length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs text-neutral-500">Datos</summary>
              <pre className="mt-1 max-h-60 overflow-auto rounded bg-neutral-50 p-2 text-xs">{JSON.stringify(e.data, null, 2)}</pre>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
