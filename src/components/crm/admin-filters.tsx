import { FilterBar, FilterField } from "@/components/commercial";
import { Input, Select } from "@/components/ui";

// Período + vendedor + zona: los filtros comunes del tablero y los reportes.
export function PeriodFilters({
  sp,
  sellers,
  zones,
  exportHref,
  children,
}: {
  sp: { desde?: string; hasta?: string; vendedor?: string; zona?: string };
  sellers: { id: string; fullName: string }[];
  zones?: { id: string; name: string }[];
  exportHref?: string;
  children?: React.ReactNode;
}) {
  return (
    <FilterBar exportHref={exportHref}>
      <FilterField label="Desde">
        <Input type="date" name="desde" defaultValue={sp.desde} />
      </FilterField>
      <FilterField label="Hasta">
        <Input type="date" name="hasta" defaultValue={sp.hasta} />
      </FilterField>
      <FilterField label="Vendedor">
        <Select name="vendedor" defaultValue={sp.vendedor ?? ""}>
          <option value="">Todos</option>
          {sellers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.fullName}
            </option>
          ))}
        </Select>
      </FilterField>
      {zones && (
        <FilterField label="Zona">
          <Select name="zona" defaultValue={sp.zona ?? ""}>
            <option value="">Todas</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </Select>
        </FilterField>
      )}
      {children}
    </FilterBar>
  );
}

export function queryString(params: Record<string, string | undefined>) {
  const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])));
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export function isUuid(value: string | undefined): value is string {
  return Boolean(value && /^[0-9a-f-]{36}$/.test(value));
}
