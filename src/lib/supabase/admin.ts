import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/env";

// Cliente con la SECRET key: saltea RLS. Solo para código de servidor que no
// corre en nombre de un usuario (webhooks, jobs) o que ya verificó el rol con
// requireRole() antes de una operación privilegiada (p.ej. aprobar presupuesto).
// Nunca importarlo desde Client Components ni pasarle input sin validar.
export function createAdminClient() {
  const env = serverEnv();
  return createSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
