import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type JobType =
  | "quote.send"
  | "clarification.send"
  | "whatsapp.send"
  | "media.download"
  | "media.process"
  | "templates.sync";

/** Encola un job (idempotente si se pasa idempotencyKey). Requiere el cliente admin. */
export async function enqueueJob(
  admin: SupabaseClient,
  job: { workspaceId: string; type: JobType; payload: Record<string, unknown>; idempotencyKey?: string; runAt?: Date; maxAttempts?: number },
): Promise<string> {
  const { data, error } = await admin.rpc("enqueue_job", {
    p_workspace: job.workspaceId,
    p_type: job.type,
    p_payload: job.payload,
    p_idempotency_key: job.idempotencyKey ?? null,
    p_run_at: (job.runAt ?? new Date()).toISOString(),
    p_max_attempts: job.maxAttempts ?? 8,
  });
  if (error) throw new Error(`enqueue_job(${job.type}): ${error.message}`);
  return data as string;
}
