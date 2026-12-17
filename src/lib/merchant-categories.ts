// Rubros de comercio. Base para validar la exclusividad por zona más adelante.
export const merchantCategories = [
  "Gastronomía",
  "Cafetería",
  "Panadería",
  "Almacén / Supermercado",
  "Indumentaria",
  "Belleza y estética",
  "Salud y farmacia",
  "Deportes",
  "Tecnología",
  "Librería",
  "Mascotas",
  "Ferretería",
  "Otro",
] as const;

export function isMerchantCategory(value: string): boolean {
  return (merchantCategories as readonly string[]).includes(value);
}
