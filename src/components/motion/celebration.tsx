"use client";

import type { ReactNode } from "react";

const colors = ["#C8F051", "#FF5B2E", "#1A1410", "#FFAA8A"];
// Posiciones fijas (no aleatorias) para que el render del servidor y del cliente coincidan.
const dots = Array.from({ length: 14 }, (_, i) => {
  const angle = (i / 14) * Math.PI * 2;
  const dist = 70 + (i % 3) * 22;
  return { dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist * 0.7, r: (i * 47) % 360, color: colors[i % colors.length] };
});

// Confirmación visible para la caja: chip grande con los puntos y un poco de confeti.
export function Celebration({ points, balance, children }: { points: number; balance?: number; children: ReactNode }) {
  const gain = points >= 0;
  return (
    <div role="status" className="relative overflow-hidden rounded-2xl border border-neutral-200 bg-white p-4 text-center">
      <div className="relative mx-auto my-2 w-fit">
        {gain &&
          dots.map((d, i) => (
            <i
              key={i}
              className="burst-dot"
              style={
                {
                  background: d.color,
                  "--dx": `${d.dx}px`,
                  "--dy": `${d.dy}px`,
                  "--r": `${d.r}deg`,
                  animationDelay: `${120 + (i % 4) * 30}ms`,
                } as React.CSSProperties
              }
            />
          ))}
        <span
          className={`relative inline-block animate-pop rounded-2xl px-5 py-2 font-num text-4xl ${
            gain ? "bg-lima text-tinta ring-[3px] ring-tinta" : "bg-neutral-900 text-white"
          }`}
        >
          {gain ? "+" : "−"}
          {Math.abs(points).toLocaleString("es-AR")} pts
        </span>
      </div>
      {balance !== undefined && (
        <p className="relative mt-3 animate-enter rounded-xl bg-neutral-900 px-4 py-2 text-white [animation-delay:100ms]">
          <span className="block text-xs uppercase tracking-wide text-neutral-300">Saldo total del cliente</span>
          <span className="font-num text-3xl">{balance.toLocaleString("es-AR")} pts</span>
        </p>
      )}
      <p className="relative mt-2 animate-enter text-sm text-neutral-700 [animation-delay:150ms]">{children}</p>
    </div>
  );
}
