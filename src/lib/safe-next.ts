// Destino interno seguro para redirigir después del login / links de email.
// Evita open redirects: "//evil.com" y "/\evil.com" (los navegadores tratan "\" como "/"),
// y caracteres de control (tab/salto de línea se eliminan al parsear la URL: "/\t/evil.com").
const BASE = "http://app.invalid";

export function safeNextPath(value: unknown, fallback = "/dashboard"): string {
  if (typeof value !== "string" || !value.startsWith("/")) return fallback;
  if (value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return fallback;
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
