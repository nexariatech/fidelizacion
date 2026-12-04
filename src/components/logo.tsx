// Isotipo de 1puntomás: el "1" en ficha naranja con el punto lima del "+".
// Mismo dibujo que la landing (1puntomas.lat).
export function Isotipo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
      <rect width="100" height="100" rx="26" fill="#FF5B2E" />
      <path d="M33 38 L52 22 H66 V80 H50 V43 L39 51 Z" fill="#1A1410" />
      <circle cx="94" cy="94" r="23" fill="#C8F051" stroke="#1A1410" strokeWidth="6" />
    </svg>
  );
}

// El isotipo hace de "1": la marca se lee "1puntomás".
export function Logo({ size = "md" }: { size?: "md" | "lg" }) {
  const big = size === "lg";
  return (
    <span className={`inline-flex items-center ${big ? "gap-2.5" : "gap-2"}`}>
      <Isotipo className={big ? "h-11 w-11" : "h-8 w-8"} />
      <span className={`font-display font-extrabold tracking-tight text-neutral-900 ${big ? "text-3xl" : "text-xl"}`}>puntomás</span>
      <span className="sr-only">1puntomás</span>
    </span>
  );
}
