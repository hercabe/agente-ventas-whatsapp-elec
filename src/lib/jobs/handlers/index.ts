import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deliverOutbound, type JobOutcome } from "@/lib/whatsapp/deliver";
import { handleQuoteSend } from "@/lib/quotes/send";
import { handleClarificationSend } from "@/lib/quotes/clarification";
import { handleMediaDownload } from "@/lib/media/download";

export type JobRow = { id: string; workspace_id: string; type: string; payload: Record<string, unknown>; attempts: number; max_attempts: number };
export type JobHandler = (admin: SupabaseClient, job: JobRow) => Promise<JobOutcome>;

// Registro de handlers por tipo de job. Las fases siguientes agregan los suyos.
export const handlers: Record<string, JobHandler> = {
  "whatsapp.send": (admin, job) => deliverOutbound(admin, String(job.payload.outboundId), job.attempts),
  "quote.send": (admin, job) => handleQuoteSend(admin, job.payload as { quoteId: string; revision: number }),
  "clarification.send": (admin, job) => handleClarificationSend(admin, job.payload as { clarificationId: string }),
  "media.download": (admin, job) => handleMediaDownload(admin, job.payload as { messageId: string }),
};

export function registerHandler(type: string, handler: JobHandler) {
  handlers[type] = handler;
}
