import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { handlers, type JobRow } from "./handlers";

// Ejecuta jobs vencidos hasta agotar la cola o el deadline.
export async function runDueJobs(admin: SupabaseClient, opts: { deadline: number; batch?: number }) {
  const stats = { claimed: 0, succeeded: 0, retried: 0, failed: 0 };
  while (Date.now() < opts.deadline) {
    const { data, error } = await admin.rpc("claim_jobs", { p_limit: opts.batch ?? 5, p_lease_seconds: 120 });
    if (error) throw new Error(`claim_jobs: ${error.message}`);
    const jobs = (data ?? []) as JobRow[];
    if (!jobs.length) break;
    stats.claimed += jobs.length;
    await Promise.all(jobs.map((job) => runOne(admin, job, stats)));
  }
  return stats;
}

async function runOne(admin: SupabaseClient, job: JobRow, stats: { succeeded: number; retried: number; failed: number }) {
  const handler = handlers[job.type];
  if (!handler) {
    await admin.rpc("fail_job", { p_job_id: job.id, p_error: `Sin handler para ${job.type}`, p_retry: false });
    stats.failed++;
    return;
  }
  try {
    const out = await handler(admin, job);
    switch (out.kind) {
      case "done":
        await admin.rpc("complete_job", { p_job_id: job.id, p_result: out.result ?? null });
        stats.succeeded++;
        break;
      case "snooze":
        await admin.rpc("snooze_job", { p_job_id: job.id, p_seconds: out.seconds, p_note: out.note });
        break;
      case "retry":
        await admin.rpc("fail_job", { p_job_id: job.id, p_error: out.error, p_retry: true, p_retry_in_seconds: out.inSeconds ?? null });
        stats.retried++;
        break;
      case "fail":
        await admin.rpc("fail_job", { p_job_id: job.id, p_error: out.error, p_retry: false });
        stats.failed++;
        break;
    }
  } catch (e) {
    await admin.rpc("fail_job", { p_job_id: job.id, p_error: e instanceof Error ? e.message : String(e), p_retry: true });
    stats.retried++;
  }
}
