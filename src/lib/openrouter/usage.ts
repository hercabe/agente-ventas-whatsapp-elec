import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChatResult } from "./client";

// Registro de cada llamada al LLM (tokens, costo, latencia) en agent_runs.
export async function recordRun(
  admin: SupabaseClient,
  r: {
    workspaceId: string;
    conversationId?: string | null;
    batchId?: string | null;
    kind: "reply" | "analysis" | "vision" | "transcription" | "pdf" | "playground" | "cotizador";
    result?: Pick<ChatResult, "model" | "usage" | "latencyMs"> | null;
    model?: string;
    costUsd?: number | null;
    latencyMs?: number;
    outcome?: string;
    guardrailBlocks?: number;
    error?: string;
  },
) {
  const { error } = await admin.from("agent_runs").insert({
    workspace_id: r.workspaceId,
    conversation_id: r.conversationId ?? null,
    batch_id: r.batchId ?? null,
    kind: r.kind,
    model: r.result?.model ?? r.model ?? null,
    prompt_tokens: r.result?.usage.prompt_tokens ?? null,
    completion_tokens: r.result?.usage.completion_tokens ?? null,
    cost_usd: r.result?.usage.cost ?? r.costUsd ?? null,
    latency_ms: r.result?.latencyMs ?? r.latencyMs ?? null,
    outcome: r.outcome ?? null,
    guardrail_blocks: r.guardrailBlocks ?? 0,
    error: r.error?.slice(0, 2000) ?? null,
  });
  if (error) console.error("[agent_runs]", error.message);
}
