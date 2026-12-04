// Fechas de filtros (YYYY-MM-DD) interpretadas en hora de Argentina.
export const TIME_ZONE = "America/Argentina/Buenos_Aires";

export type Period = { from: Date; to: Date; fromDate: string; toDate: string };

function isoDate(value: string | null | undefined) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export function todayAr(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(now);
}

export function startOfDayAr(date: string) {
  return new Date(`${date}T00:00:00-03:00`);
}

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Por defecto: el mes en curso. "to" es inclusivo en la UI y exclusivo acá.
export function parsePeriod(from?: string | null, to?: string | null): Period {
  const today = todayAr();
  const fromDate = isoDate(from) ?? `${today.slice(0, 8)}01`;
  const toDate = isoDate(to) ?? today;
  return { from: startOfDayAr(fromDate), to: startOfDayAr(addDays(toDate, 1)), fromDate, toDate };
}
