import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logEvent } from "@/lib/audit";
import { serverEnv } from "@/lib/env";
import type { JobOutcome } from "@/lib/whatsapp/deliver";
import { sendMessage } from "@/lib/whatsapp/send";
import { computeWindow } from "@/lib/whatsapp/window";
import { enqueueJob } from "@/lib/jobs/queue";
import type { ApprovedSnapshot } from "./render";

// Job "quote.send": el bot envía EXACTAMENTE el snapshot aprobado, una sola vez.
//  · Ventana abierta → mensaje(s) del snapshot (idempotente por parte).
//  · Ventana cerrada → template "presupuesto_listo"; el detalle sale cuando el
//    cliente responde (envio_pendiente) — ver resumePendingQuotes().

export async function handleQuoteSend(admin: SupabaseClient, payload: { quoteId: string; revision: number }): Promise<JobOutcome> {
  const { data: q, error } = await admin
    .from("quotes")
    .select("id, workspace_id, numero, estado, aprobado_revision, aprobado_snapshot, enviado_revision, contact_id, quote_requests(conversation_id), contacts(nombre, razon_social)")
    .eq("id", payload.quoteId)
    .single();
  if (error) return { kind: "fail", error: error.message };
  if (q.aprobado_revision !== payload.revision || !q.aprobado_snapshot) {
    return { kind: "done", result: { skipped: "revision no aprobada o reemplazada" } };
  }
  if (q.enviado_revision !== null && q.enviado_revision >= payload.revision && q.estado !== "aprobado") {
    return { kind: "done", result: { already: true } };
  }

  const snapshot = q.aprobado_snapshot as ApprovedSnapshot;
  const req = (Array.isArray(q.quote_requests) ? q.quote_requests[0] : q.quote_requests) as { conversation_id: string | null } | null;
  let conversationId = req?.conversation_id ?? null;
  if (!conversationId) {
    const { data: c } = await admin.from("conversations").select("id").eq("contact_id", q.contact_id).order("last_message_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
    conversationId = c?.id ?? null;
  }
  if (!conversationId) {
    if (serverEnv().WHATSAPP_SEND_MODE === "dry_run") {
      await markSent(admin, q.id, payload.revision, q.enviado_revision, "dryrun.sin-conversacion");
      await logEvent(admin, { workspaceId: q.workspace_id, type: "quote.send.dry_run", entity: "quote", entityId: q.id, data: { mensajes: snapshot.mensajes } });
      return { kind: "done", result: { dryRun: true, noConversation: true } };
    }
    await logEvent(admin, { workspaceId: q.workspace_id, type: "quote.send.no_conversation", entity: "quote", entityId: q.id, level: "error" });
    return { kind: "fail", error: "El contacto no tiene conversación de WhatsApp" };
  }

  const { data: conv } = await admin.from("conversations").select("window_expires_at").eq("id", conversationId).single();
  const window = computeWindow(conv?.window_expires_at);

  if (window.open) {
    for (let i = 0; i < snapshot.mensajes.length; i++) {
      const r = await sendMessage(admin, {
        conversationId,
        origin: "quote",
        content: { type: "text", body: snapshot.mensajes[i] },
        idempotencyKey: `quote:${q.id}:rev:${payload.revision}:part:${i}`,
        hasApprovedSnapshot: true,
      });
      if (r.status === "blocked") {
        if (r.reason === "window_closed") return sendTemplate(admin, q, conversationId, payload.revision, snapshot);
        return { kind: "fail", error: r.detail };
      }
    }
    await markSent(admin, q.id, payload.revision, q.enviado_revision, null);
    return { kind: "done", result: { partes: snapshot.mensajes.length } };
  }
  return sendTemplate(admin, q, conversationId, payload.revision, snapshot);
}

async function sendTemplate(
  admin: SupabaseClient,
  q: { id: string; workspace_id: string; numero: number; contacts: unknown },
  conversationId: string,
  revision: number,
  snapshot: ApprovedSnapshot,
): Promise<JobOutcome> {
  const { data: tpl } = await admin
    .from("templates")
    .select("name, language")
    .eq("workspace_id", q.workspace_id)
    .eq("purpose", "presupuesto_listo")
    .eq("status", "APPROVED")
    .limit(1)
    .maybeSingle();
  if (!tpl) {
    await logEvent(admin, { workspaceId: q.workspace_id, type: "quote.send.no_template", entity: "quote", entityId: q.id, level: "error", data: { motivo: "Ventana cerrada y no hay template 'presupuesto_listo' aprobado" } });
    return { kind: "retry", error: "Ventana cerrada y sin template aprobado; se reintenta", inSeconds: 1800 };
  }
  const contacto = (Array.isArray(q.contacts) ? q.contacts[0] : q.contacts) as { nombre: string | null; razon_social: string | null } | null;
  const r = await sendMessage(admin, {
    conversationId,
    origin: "quote",
    content: { type: "template", name: tpl.name, language: tpl.language, bodyParams: [contacto?.nombre ?? contacto?.razon_social ?? "", String(snapshot.numero)] },
    idempotencyKey: `quote:${q.id}:rev:${revision}:template`,
    hasApprovedSnapshot: true,
  });
  if (r.status === "blocked") return { kind: "fail", error: r.detail };
  await admin.from("quotes").update({ envio_pendiente: true, envio_template_at: new Date().toISOString() }).eq("id", q.id);
  return { kind: "done", result: { template: tpl.name, pendiente: true } };
}

async function markSent(admin: SupabaseClient, quoteId: string, revision: number, prevSent: number | null, wamid: string | null) {
  // Si se envía una versión 2+ el presupuesto pasa a "En negociación".
  const estado = prevSent !== null && revision > prevSent ? "en_negociacion" : "enviado";
  await admin
    .from("quotes")
    .update({ estado, enviado_at: new Date().toISOString(), enviado_revision: revision, envio_pendiente: false, ...(wamid ? { wamid_envio: wamid } : {}) })
    .eq("id", quoteId);
}

/** Tras un inbound del cliente (ventana abierta): despacha presupuestos pendientes de detalle. */
export async function resumePendingQuotes(admin: SupabaseClient, workspaceId: string, contactId: string) {
  const { data } = await admin.from("quotes").select("id, aprobado_revision").eq("contact_id", contactId).eq("envio_pendiente", true);
  for (const q of data ?? []) {
    await enqueueJob(admin, {
      workspaceId,
      type: "quote.send",
      payload: { quoteId: q.id, revision: q.aprobado_revision },
      idempotencyKey: `quote:${q.id}:rev:${q.aprobado_revision}:resume`,
    });
  }
}
