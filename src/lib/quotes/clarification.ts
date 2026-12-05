import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobOutcome } from "@/lib/whatsapp/deliver";
import { sendMessage } from "@/lib/whatsapp/send";
import { computeWindow } from "@/lib/whatsapp/window";

// Job "clarification.send": pregunta de aclaración pedida desde la mesa de cotización.
// Pasa por el guardrail (origin "clarification") y respeta la ventana (template si está cerrada).
export async function handleClarificationSend(admin: SupabaseClient, payload: { clarificationId: string }): Promise<JobOutcome> {
  const { data: c, error } = await admin
    .from("clarification_requests")
    .select("id, workspace_id, pregunta, estado, quote_request_id, quote_requests(conversation_id, contact_id, contacts(nombre))")
    .eq("id", payload.clarificationId)
    .single();
  if (error) return { kind: "fail", error: error.message };
  if (c.estado !== "pending") return { kind: "done", result: { estado: c.estado } };
  const req = (Array.isArray(c.quote_requests) ? c.quote_requests[0] : c.quote_requests) as { conversation_id: string | null; contact_id: string; contacts: { nombre: string | null } | { nombre: string | null }[] } | null;
  let conversationId = req?.conversation_id ?? null;
  if (!conversationId && req) {
    const { data: conv } = await admin
      .from("conversations")
      .select("id")
      .eq("contact_id", req.contact_id)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    conversationId = conv?.id ?? null;
  }
  if (!conversationId) {
    await admin.from("clarification_requests").update({ estado: "failed", motivo_bloqueo: "Sin conversación de WhatsApp" }).eq("id", c.id);
    return { kind: "done", result: { failed: "no_conversation" } };
  }

  const { data: conv } = await admin.from("conversations").select("window_expires_at").eq("id", conversationId).single();
  let r;
  if (computeWindow(conv?.window_expires_at).open) {
    r = await sendMessage(admin, { conversationId, origin: "clarification", content: { type: "text", body: c.pregunta }, idempotencyKey: `clarification:${c.id}` });
  } else {
    const { data: tpl } = await admin.from("templates").select("name, language").eq("workspace_id", c.workspace_id).eq("purpose", "aclaracion_pedido").eq("status", "APPROVED").limit(1).maybeSingle();
    if (!tpl) {
      await admin.from("clarification_requests").update({ estado: "blocked", motivo_bloqueo: "Ventana cerrada y sin template 'aclaracion_pedido' aprobado" }).eq("id", c.id);
      return { kind: "done", result: { blocked: "window_closed" } };
    }
    const contacto = req ? (Array.isArray(req.contacts) ? req.contacts[0] : req.contacts) : null;
    r = await sendMessage(admin, {
      conversationId,
      origin: "clarification",
      content: { type: "template", name: tpl.name, language: tpl.language, bodyParams: [contacto?.nombre ?? "", c.pregunta] },
      idempotencyKey: `clarification:${c.id}:template`,
    });
  }
  if (r.status === "blocked") {
    await admin.from("clarification_requests").update({ estado: "blocked", motivo_bloqueo: r.detail }).eq("id", c.id);
    return { kind: "done", result: { blocked: r.reason } };
  }
  await admin.from("clarification_requests").update({ estado: "sent", sent_at: new Date().toISOString() }).eq("id", c.id);
  return { kind: "done" };
}
