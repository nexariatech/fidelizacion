// CSV para Excel en español: separador ";" (la coma es decimal) y BOM UTF-8
// para que respete tildes.
export function toCsv(headers: string[], rows: (string | number | boolean | null | undefined | Date)[][]) {
  const cell = (v: string | number | boolean | null | undefined | Date) => {
    if (v === null || v === undefined) return "";
    const s = v instanceof Date ? v.toISOString() : typeof v === "number" ? String(v).replace(".", ",") : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [headers, ...rows].map((r) => r.map(cell).join(";")).join("\r\n");
}
