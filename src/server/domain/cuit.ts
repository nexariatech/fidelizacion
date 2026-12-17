// CUIT/CUIL argentino: 11 dígitos, el último es verificador (módulo 11).

export function normalizeCuit(raw: string): string {
  return raw.replace(/[\s-]/g, "");
}

// "30712345671" → "30-71234567-1"
export function formatCuit(cuit: string): string {
  return cuit.replace(/^(\d{2})(\d{8})(\d)$/, "$1-$2-$3");
}

const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

export function isValidCuit(raw: string): boolean {
  const cuit = normalizeCuit(raw);
  if (!/^\d{11}$/.test(cuit)) return false;
  const sum = weights.reduce((acc, w, i) => acc + w * Number(cuit[i]), 0);
  const check = 11 - (sum % 11);
  if (check === 10) return false;
  return (check === 11 ? 0 : check) === Number(cuit[10]);
}
