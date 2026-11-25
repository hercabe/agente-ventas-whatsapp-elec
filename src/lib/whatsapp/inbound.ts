import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enqueueJob } from "@/lib/jobs/queue";
import { resumePendingQuotes } from "@/lib/quotes/send";
import type { NormalizedMessage } from "@/lib/ycloud/normalize";

export type InboundContext = {
  workspaceId: string;
  conversationId: string;
  contactId: string;
  messageId: string;
  newContact: boolean;
  msg: NormalizedMessage;
};

type Hook = (admin: SupabaseClient, ctx: InboundContext) => Promise<void>;
const hooks: Hook[] = [];

/** Las fases siguientes (buffer/agente) registran acá su reacción a cada inbound. */
export function onInbound(hook: Hook) {
  hooks.push(hook);
}

// Efectos de un inbound nuevo (después de la ingesta atómica). Solo encola trabajo: el
// webhook tiene que responder en < 6 s.
export async function afterInbound(admin: SupabaseClient, ctx: InboundContext) {
  if (ctx.msg.media?.ycloud_link) {
    await enqueueJob(admin, { workspaceId: ctx.workspaceId, type: "media.download", payload: { messageId: ctx.messageId }, idempotencyKey: `media:${ctx.messageId}` });
  }
  // El cliente escribió → la ventana se abrió: despachar presupuestos que esperaban (template enviado).
  await resumePendingQuotes(admin, ctx.workspaceId, ctx.contactId);
  for (const hook of hooks) await hook(admin, ctx);
}
