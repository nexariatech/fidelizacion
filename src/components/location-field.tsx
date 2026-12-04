"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { CircleMarker, Map as LeafletMap } from "leaflet";
import { Button } from "./ui";

// Ubicación del comercio: "Usar mi ubicación" (el vendedor está en la puerta)
// o tocar el mapa. Envía lat y lng como campos ocultos.
export function LocationField({ defaultLat, defaultLng }: { defaultLat?: number | null; defaultLng?: number | null }) {
  const [point, setPoint] = useState<[number, number] | null>(defaultLat != null && defaultLng != null ? [defaultLat, defaultLng] : null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<CircleMarker | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !ref.current || mapRef.current) return;
      const map = L.map(ref.current).setView(point ?? [-34.6037, -58.3816], point ? 16 : 12);
      mapRef.current = map;
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap",
      }).addTo(map);
      map.on("click", (e) => setPoint([e.latlng.lat, e.latlng.lng]));
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    (async () => {
      const map = mapRef.current;
      if (!map || !point) return;
      const L = (await import("leaflet")).default;
      markerRef.current?.remove();
      markerRef.current = L.circleMarker(point, { radius: 9, color: "#fff", weight: 2, fillColor: "#C2380F", fillOpacity: 1 }).addTo(map);
      map.setView(point, Math.max(map.getZoom(), 16));
    })();
  }, [point, open]);

  useEffect(
    () => () => {
      mapRef.current?.remove();
      mapRef.current = null;
    },
    [],
  );

  function useMyLocation() {
    setError(null);
    if (!("geolocation" in navigator)) return setError("Este dispositivo no comparte ubicación.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPoint([pos.coords.latitude, pos.coords.longitude]);
        setOpen(true);
      },
      () => setError("No se pudo obtener la ubicación. Revisá el permiso del navegador."),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  return (
    <div className="space-y-2">
      <span className="text-sm font-medium text-neutral-700">Ubicación en el mapa</span>
      <input type="hidden" name="lat" value={point ? point[0].toFixed(6) : ""} />
      <input type="hidden" name="lng" value={point ? point[1].toFixed(6) : ""} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" onClick={useMyLocation}>
          Usar mi ubicación
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen((v) => !v)}>
          {open ? "Ocultar mapa" : "Marcar en el mapa"}
        </Button>
        {point && (
          <>
            <span className="text-xs text-neutral-500">
              {point[0].toFixed(5)}, {point[1].toFixed(5)}
            </span>
            <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => setPoint(null)}>
              Quitar
            </button>
          </>
        )}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {open && <div ref={ref} className="z-0 h-64 w-full overflow-hidden rounded-lg border border-neutral-200" />}
      {open && <p className="text-xs text-neutral-500">Tocá el mapa para marcar el comercio.</p>}
    </div>
  );
}
