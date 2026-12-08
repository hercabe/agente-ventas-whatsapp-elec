import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // "Pedidos" pasó a llamarse "Cotizador".
  redirects() {
    return [
      { source: "/pedidos", destination: "/cotizador", permanent: true },
      // "Aprendizaje" pasó a "Aprendizaje técnico" (equivalencias, reglas y kits).
      { source: "/equivalencias", destination: "/aprendizaje", permanent: true },
    ];
  },
  partialPrefetching: true,
  experimental: {
    // Importación de catálogo CSV desde /catalogo. Vercel corta el body en 4,5 MB:
    // catálogos más grandes se importan con `npm run catalog:import`.
    serverActions: { bodySizeLimit: "4mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
