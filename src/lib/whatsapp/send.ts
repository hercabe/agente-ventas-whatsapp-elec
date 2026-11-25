import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { audit } from "@/lib/audit";
import { contentText, decideSend, toYCloudBody, type OutgoingContent, type SendOrigin } from "./policy";
import { computeWindow } from "./window";

// ÚNICO camino de salida hacia WhatsApp (bot, humano, presupuesto, aclaraciones).
// Aplica la política (ventana 24h, guardrail, snapshot) y deja el envío en el
// outbox + job "whatsapp.send". La entrega real la hace deliver.ts.

export type SendInput = {
  conversationId: string;
  origin: SendOrigin;
  content: OutgoingContent;
  idempotencyKey: string;
  actorId?: string | null;
  /** Solo humano + admin: enviar fuera de ventana con motivo (queda auditado). */
  override?: { byAdmin: boolean; reason: string } | null;
  hasApprovedSnapshot?: boolean;
};

export type SendOutcome =
  | { status: "queued"; outboundId: string; messageId: string; duplicate: boolean; override: boolean }
  | { status: "blocked"; reason: string; detail: string };

const SOURCE: Record<SendOrigin, string> = {
  bot: "bot",
  clarification: "bot",
  human: "human_dashboard",
  quote: "bot",
  system: "system",
};

export async function sendMessage(admin: SupabaseClient, input: SendInput): Promise<SendOutcome> {
  const { data: conv, error } = await admin
    .from("conversations")
    .select("id, workspace_id, window_expires_at")
    .eq("id", input.conversationId)
    .single();
  if (error) throw new Error(`Conversación: ${error.message}`);

  const decision = decideSend({
    origin: input.origin,
    content: input.content,
    window: computeWindow(conv.window_expires_at),
    override: input.override,
    hasApprovedSnapshot: input.hasApprovedSnapshot,
  });

  if (decision.action === "block") {
    await admin.rpc("record_blocked_outbound", {
      p_conversation_id: conv.id,
      p_origin: input.origin,
      p_reason: decision.detail,
      p_preview_text: contentText(input.content),
      p_created_by: input.actorId ?? null,
    });
    return { status: "blocked", reason: decision.reason, detail: decision.detail };
  }

  const kind = input.content.type === "buttons" ? "interactive" : input.content.type;
  const { data, error: outErr } = await admin.rpc("create_outbound", {
    p_conversation_id: conv.id,
    p_origin: input.origin,
    p_kind: kind,
    p_payload: toYCloudBody(input.content),
    p_idempotency_key: input.idempotencyKey,
    p_preview_text: contentText(input.content),
    p_message_type: input.content.type === "buttons" ? "interactive" : input.content.type === "media" ? input.content.mediaType : input.content.type,
    p_source: SOURCE[input.origin],
    p_created_by: input.actorId ?? null,
    p_override_by: decision.override ? (input.actorId ?? null) : null,
    p_override_reason: decision.override ? (input.override?.reason ?? null) : null,
    p_interactive: input.content.type === "buttons" ? { buttons: input.content.buttons } : null,
  });
  if (outErr) throw new Error(`create_outbound: ${outErr.message}`);
  const row = (data as { outbound_id: string; message_id: string; duplicate: boolean }[])[0];

  if (decision.override && !row.duplicate) {
    await audit(admin, {
      workspaceId: conv.workspace_id,
      actorId: input.actorId ?? null,
      action: "whatsapp.window_override",
      entity: "conversation",
      entityId: conv.id,
      data: { reason: input.override?.reason, outbound_id: row.outbound_id },
    });
  }
  return { status: "queued", outboundId: row.outbound_id, messageId: row.message_id, duplicate: row.duplicate, override: decision.override };
}
