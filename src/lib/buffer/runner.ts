import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runAgentForBatch } from "@/lib/agent/engine";

// Procesa buffers vencidos (silencio del cliente) → un lote por conversación → motor del bot.
export async function runDueBuffers(admin: SupabaseClient, opts: { deadline: number }) {
  const stats = { claimed: 0, processed: 0, errors: 0 };
  while (Date.now() < opts.deadline - 15_000) {
    const { data, error } = await admin.rpc("claim_due_buffers", { p_limit: 3, p_lease_seconds: 120 });
    if (error) throw new Error(`claim_due_buffers: ${error.message}`);
    const rows = (data ?? []) as { conversation_id: string; workspace_id: string; version: number; message_ids: string[] }[];
    if (!rows.length) break;
    stats.claimed += rows.length;
    await Promise.all(
      rows.map(async (r) => {
        try {
          if (r.message_ids.length) {
            await runAgentForBatch(admin, { workspaceId: r.workspace_id, conversationId: r.conversation_id, messageIds: r.message_ids });
          }
          stats.processed++;
        } catch (e) {
          stats.errors++;
          console.error("[buffer]", r.conversation_id, e);
          await admin.from("events").insert({ workspace_id: r.workspace_id, type: "buffer.error", entity: "conversation", entity_id: r.conversation_id, level: "error", data: { error: (e as Error).message } });
        } finally {
          await admin.rpc("complete_buffer", { p_conversation_id: r.conversation_id, p_version: r.version, p_processed: r.message_ids });
        }
      }),
    );
  }
  return stats;
}
