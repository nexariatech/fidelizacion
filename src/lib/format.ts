const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });
const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" });

export function formatMoney(cents: number) {
  return money.format(cents / 100);
}

export function formatDate(date: Date | string) {
  return dateTime.format(new Date(date));
}

// Acepta "1234", "1234,50", "1.234,50" o "1234.50". Devuelve centavos o null.
export function parseMoneyToCents(raw: string): number | null {
  let value = raw.trim().replace(/\s|\$/g, "");
  if (!value) return null;
  if (value.includes(",")) value = value.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}

// Atributos para los campos de importe: el navegador valida antes de enviar.
// Sin separador de miles: parseMoneyToCents acepta todo lo que este patrón deja pasar.
export const moneyInputProps = {
  inputMode: "decimal",
  pattern: "\\d+([.,]\\d{1,2})?",
  title: "Solo números, con hasta 2 decimales. Ej: 1500 o 1500,50",
} as const;

export const movementLabels: Record<string, string> = {
  purchase: "Compra",
  purchase_void: "Compra anulada",
  redemption: "Canje",
  redemption_cancel: "Canje cancelado",
  profile_bonus: "Regalo por completar tus datos", // histórico
};

const TZ = "America/Argentina/Buenos_Aires";
const dateTimeAr = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: TZ });
const dayAr = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeZone: TZ });
const weekdayAr = new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });

// Fechas en hora de Argentina (el servidor corre en UTC).
export function formatDateTimeAr(date: Date | string | null | undefined) {
  return date ? dateTimeAr.format(new Date(date)) : "—";
}

export function formatDayAr(date: Date | string | null | undefined) {
  if (!date) return "—";
  // "2026-12-04" (columna date) se muestra tal cual, sin correrse un día.
  const d = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00-03:00`) : new Date(date);
  return dayAr.format(d);
}

export function formatWhen(date: Date | string | null | undefined) {
  return date ? weekdayAr.format(new Date(date)) : "—";
}

// Valor para <input type="datetime-local"> en hora de Argentina.
export function toLocalInput(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export function moneyInput(cents: number) {
  return (cents / 100).toFixed(2).replace(".", ",");
}
