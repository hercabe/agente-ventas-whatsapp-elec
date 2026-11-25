import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { audit } from "@/lib/audit";
import { canMoveStage } from "./stages";

/** Mueve la etapa comercial de un presupuesto. Llamar tras requireRole(["admin","vendedor"]). */
export async function moveQuoteStage(
  admin: SupabaseClient,
  a: { workspaceId: string; actorId: string; quoteId: string; estado: string; motivo?: string | null },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data: q } = await admin.from("quotes").select("id, estado").eq("id", a.quoteId).eq("workspace_id", a.workspaceId).single();
  if (!q) throw new Error("Presupuesto no encontrado");
  if (!canMoveStage(q.estado, a.estado)) return { ok: false, message: `No se puede pasar de ${q.estado} a ${a.estado}.` };
  const motivo = a.motivo?.trim() || null;
  const { error } = await admin
    .from("quotes")
    .update({ estado: a.estado, ...(a.estado === "perdido" ? { motivo_perdida: motivo } : {}) })
    .eq("id", a.quoteId);
  if (error) throw new Error(error.message);
  await audit(admin, { workspaceId: a.workspaceId, actorId: a.actorId, action: "quote.stage_changed", entity: "quote", entityId: a.quoteId, data: { from: q.estado, to: a.estado, motivo } });
  return { ok: true };
}
