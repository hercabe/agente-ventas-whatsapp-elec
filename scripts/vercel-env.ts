/**
 * Copia las variables de .env.local al proyecto de Vercel vinculado (production),
 * sin imprimir los valores. APP_BASE_URL y WHATSAPP_SEND_MODE se pasan aparte.
 *
 *   npm run vercel:env -- https://tu-app.vercel.app [dry_run|live]
 */
import { execFileSync } from "node:child_process";
import { parseArgs, requireVar } from "./_env";

const { positional } = parseArgs();
const baseUrl = (positional[0] ?? "").replace(/\/$/, "");
const mode = positional[1] ?? "dry_run";
if (!/^https:\/\//.test(baseUrl) || !["dry_run", "live"].includes(mode)) {
  console.error("Uso: npm run vercel:env -- https://tu-app.vercel.app [dry_run|live]");
  process.exit(1);
}

const vars: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: requireVar("NEXT_PUBLIC_SUPABASE_URL"),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: requireVar("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
  SUPABASE_SECRET_KEY: requireVar("SUPABASE_SECRET_KEY"),
  APP_ENCRYPTION_KEY: requireVar("APP_ENCRYPTION_KEY"),
  JOBS_TICK_SECRET: requireVar("JOBS_TICK_SECRET"),
  APP_BASE_URL: baseUrl,
  WHATSAPP_SEND_MODE: mode,
};

for (const [name, value] of Object.entries(vars)) {
  const sensitive = !name.startsWith("NEXT_PUBLIC_") && !["APP_BASE_URL", "WHATSAPP_SEND_MODE"].includes(name);
  execFileSync(
    "npx",
    ["vercel", "env", "add", name, "production", "--force", ...(sensitive ? ["--sensitive"] : [])],
    { input: value, stdio: ["pipe", "ignore", "pipe"] },
  );
  console.log(`✓ ${name}${sensitive ? " (sensible)" : ` = ${name.startsWith("NEXT_PUBLIC_SUPABASE_PUBLISHABLE") ? "…" : value}`}`);
}
console.log("Listo. Redeployá para que tomen efecto: npx vercel deploy --prod");
