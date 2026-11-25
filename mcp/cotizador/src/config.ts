// Configuración del MCP: URL + publishable key de Supabase (públicas).
// NUNCA usa la secret key: cada persona opera con su propio JWT y la RLS aplica.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(here, "..", "..", "..");

export function loadConfig() {
  // Permite configurar por env (.mcp.json) o tomar las NEXT_PUBLIC_* del .env.local del repo.
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_PUBLISHABLE_KEY) {
    const envFile = join(REPO_ROOT, ".env.local");
    if (existsSync(envFile)) process.loadEnvFile(envFile);
  }
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Faltan SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY (o NEXT_PUBLIC_* en .env.local del repo).",
    );
  }
  return { url, key };
}

export const SESSION_FILE =
  process.env.COTIZADOR_SESSION_FILE ?? join(homedir(), ".config", "agente-ventas", "cotizador-session.json");
