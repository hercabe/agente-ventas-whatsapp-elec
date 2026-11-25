import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Auditoría de acciones sensibles y eventos de observabilidad.
// Se escribe con el cliente admin (service_role); fallar al auditar no corta el flujo.

export async function audit(
  admin: SupabaseClient,
  e: { workspaceId: string; actorId: string | null; action: string; entity?: string; entityId?: string; data?: unknown },
) {
  const { error } = await admin.from("audit_log").insert({
    workspace_id: e.workspaceId,
    actor_id: e.actorId,
    action: e.action,
    entity: e.entity ?? null,
    entity_id: e.entityId ?? null,
    data: e.data ?? {},
  });
  if (error) console.error("[audit]", e.action, error.message);
}

export async function logEvent(
  admin: SupabaseClient,
  e: { workspaceId: string; type: string; entity?: string; entityId?: string; level?: "debug" | "info" | "warn" | "error"; data?: unknown },
) {
  const { error } = await admin.from("events").insert({
    workspace_id: e.workspaceId,
    type: e.type,
    entity: e.entity ?? null,
    entity_id: e.entityId ?? null,
    level: e.level ?? "info",
    data: e.data ?? {},
  });
  if (error) console.error("[event]", e.type, error.message);
}
