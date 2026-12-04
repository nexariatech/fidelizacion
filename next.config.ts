import type { NextConfig } from "next";

// En desarrollo se permite abrir la app desde túneles HTTPS (VS Code Ports,
// Cloudflare) para probar en el celular. En producción no se relaja nada.
// "**" porque las URLs de VS Code tienen dos niveles: xxx-3000.brs.devtunnels.ms
const devTunnels = ["**.devtunnels.ms", "*.trycloudflare.com"];
const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  // Fotos de visitas: el navegador las achica antes de subirlas (~300 KB), pero
  // se deja margen para PDFs. Vercel corta los cuerpos de más de 4,5 MB.
  experimental: {
    serverActions: {
      bodySizeLimit: "4mb",
      // VS Code reescribe el header Origin a localhost:3000 y deja el dominio
      // real en x-forwarded-host; por eso también se permite localhost.
      ...(isDev && { allowedOrigins: [...devTunnels, "localhost:3000"] }),
    },
  },
  ...(isDev && { allowedDevOrigins: devTunnels }),
};

export default nextConfig;
