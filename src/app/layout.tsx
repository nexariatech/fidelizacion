import type { Metadata, Viewport } from "next";
import { Archivo, Figtree } from "next/font/google";
import "./globals.css";

const figtree = Figtree({ variable: "--font-figtree", subsets: ["latin"] });
const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], axes: ["wdth"] });

export const metadata: Metadata = {
  title: { default: "1puntomás", template: "%s · 1puntomás" },
  description: "Suma puntos con tu DNI y canjea premios en los comercios de tu barrio.",
  manifest: "/manifest.webmanifest",
  applicationName: "1puntomás",
  appleWebApp: { title: "1puntomás", capable: true, statusBarStyle: "default" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#FF5B2E" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className={`${figtree.variable} ${archivo.variable}`}>{children}</body>
    </html>
  );
}
