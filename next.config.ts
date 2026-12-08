import type { NextConfig } from "next";

// Cabeceras de seguridad para todas las rutas.
// - frame-ancestors/X-Frame-Options: nadie puede embeber el dashboard en un iframe (clickjacking sobre "Aprobar").
// - nosniff: el navegador respeta el Content-Type declarado.
// - Referrer-Policy: no filtra rutas internas (ids de presupuestos/conversaciones) a sitios externos.
// - Permissions-Policy: la app no usa cámara, micrófono ni ubicación.
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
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
