import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "1puntomás",
    short_name: "1puntomás",
    description: "Tus puntos y premios en todos los comercios adheridos",
    start_url: "/cliente",
    display: "standalone",
    background_color: "#FBF8F5",
    theme_color: "#FF5B2E",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
