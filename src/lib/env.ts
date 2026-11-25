import "server-only";
import { z } from "zod";

// Variables de entorno del servidor, validadas de forma perezosa (en el primer uso)
// para que `next build` no falle por variables que solo se usan en runtime.
const serverSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_SECRET_KEY: z.string().min(1),
  // 32 bytes en base64: `openssl rand -base64 32`
  APP_ENCRYPTION_KEY: z.string().min(1).optional(),
  JOBS_TICK_SECRET: z.string().min(16).optional(),
  APP_BASE_URL: z.url().optional(),
  // dry_run: no llama a YCloud, solo registra el envío (útil hasta conectar WhatsApp).
  WHATSAPP_SEND_MODE: z.enum(["live", "dry_run"]).default("dry_run"),
});

export type ServerEnv = z.infer<typeof serverSchema>;

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Variables de entorno inválidas: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function requireEnv<K extends keyof ServerEnv>(key: K): NonNullable<ServerEnv[K]> {
  const value = serverEnv()[key];
  if (value === undefined || value === null || value === "") {
    throw new Error(`Falta la variable de entorno ${String(key)}`);
  }
  return value as NonNullable<ServerEnv[K]>;
}
