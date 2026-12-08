import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { FileSessionStore } from "./auth/session-store.ts";
import { loadConfig, SESSION_FILE } from "./config.ts";

export type Role = "admin" | "vendedor" | "viewer";
export type Membership = { userId: string; email: string | null; workspaceId: string; workspaceName: string; role: Role };

export const sessionStore = new FileSessionStore(SESSION_FILE);

export function createUserClient(): SupabaseClient {
  const { url, key } = loadConfig();
  return createClient(url, key, {
    auth: {
      storage: sessionStore,
      storageKey: "cotizador-auth",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

export class NotLoggedInError extends Error {
  constructor() {
    super(
      "No hay sesión iniciada en el cotizador. Ejecutá en una terminal: `npm run cotizador:login` (con tu usuario del dashboard) y reiniciá el MCP con /mcp.",
    );
  }
}

/** Valida la sesión (getUser contra Auth) y obtiene workspace + rol vía RLS. */
export async function resolveMembership(client: SupabaseClient): Promise<Membership> {
  const { data: userData, error: userErr } = await client.auth.getUser();
  if (userErr || !userData.user) throw new NotLoggedInError();
  const { data, error } = await client.rpc("get_my_membership");
  if (error) throw new Error(`No se pudo leer la membresía: ${error.message}`);
  const row = (data as { workspace_id: string; workspace_name: string; role: Role }[] | null)?.[0];
  if (!row) throw new Error("Tu usuario no pertenece a ningún workspace. Pedile al admin que te invite.");
  if (row.role === "admin") {
    // La base solo reconoce a un admin con sesión verificada en dos pasos (aal2).
    const { data: aal } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") {
      throw new Error(
        aal?.nextLevel === "aal2"
          ? "Tu sesión de admin no pasó por la verificación en dos pasos. Ejecutá `npm run cotizador:login` (te pide el código de la app) y reiniciá el MCP con /mcp."
          : "Como admin tenés que activar la verificación en dos pasos: entrá al dashboard (te lo pide al iniciar sesión), después ejecutá `npm run cotizador:login` y reiniciá el MCP con /mcp.",
      );
    }
  }
  return {
    userId: userData.user.id,
    email: userData.user.email ?? null,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    role: row.role,
  };
}
