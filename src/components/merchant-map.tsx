"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { Map as LeafletMap } from "leaflet";

export type MapMarker = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  href?: string;
  subtitle?: string;
  color?: string;
};

// Centro por defecto: Buenos Aires.
const DEFAULT_CENTER: [number, number] = [-34.6037, -58.3816];

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Mapa de comercios con OpenStreetMap (sin claves ni costo). Se carga solo en
// el navegador.
export function MerchantMap({ markers, height = 420, showMe = false }: { markers: MapMarker[]; height?: number; showMe?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !ref.current) return;
      mapRef.current?.remove();
      const map = L.map(ref.current, { scrollWheelZoom: false }).setView(DEFAULT_CENTER, 12);
      mapRef.current = map;
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);
      const points: [number, number][] = [];
      for (const m of markers) {
        points.push([m.lat, m.lng]);
        const popup = `<strong>${escape(m.name)}</strong>${m.subtitle ? `<br/>${escape(m.subtitle)}` : ""}${
          m.href ? `<br/><a href="${escape(m.href)}">Abrir ficha</a>` : ""
        }<br/><a target="_blank" rel="noreferrer" href="https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lng}">Cómo llegar</a>`;
        L.circleMarker([m.lat, m.lng], { radius: 9, color: "#fff", weight: 2, fillColor: m.color ?? "#C2380F", fillOpacity: 0.95 })
          .bindPopup(popup)
          .addTo(map);
      }
      if (points.length === 1) map.setView(points[0], 15);
      else if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [30, 30] });
      if (showMe && "geolocation" in navigator) {
        navigator.geolocation.getCurrentPosition((pos) => {
          if (cancelled) return;
          L.circleMarker([pos.coords.latitude, pos.coords.longitude], { radius: 7, color: "#fff", weight: 2, fillColor: "#16a34a", fillOpacity: 1 })
            .bindPopup("Estás acá")
            .addTo(map);
        });
      }
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [markers, showMe]);

  return <div ref={ref} style={{ height }} className="z-0 w-full overflow-hidden rounded-xl border border-neutral-200" />;
}

export const statusColors: Record<string, string> = {
  potential: "#737373",
  negotiating: "#d97706",
  contracted: "#ea580c",
  active: "#16a34a",
  suspended: "#dc2626",
  terminated: "#7f1d1d",
};
