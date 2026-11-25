import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logEvent } from "@/lib/audit";
import { serverEnv } from "@/lib/env";
import { getIntegration } from "@/lib/integrations/store";
import { checkBotOutput } from "@/lib/agent/guardrails";
import { sendDirectly, YCloudError } from "@/lib/ycloud/client";
import type { YCloudSendBody } from "@/lib/ycloud/types";
import { computeWindow } from "./window";

// Entrega de un saliente del outbox (job "whatsapp.send").
// YCloud no tiene idempotency key: ante timeout/5xx marcamos 'unknown' y esperamos
// el webhook de estado (correlacionado por externalId = outbound.id) antes de reintentar.

export type JobOutcome =
  | { kind: "done"; result?: Record<string, unknown> }
  | { kind: "retry"; error: string; inSeconds?: number }
  | { kind: "snooze"; seconds: number; note: string }
  | { kind: "fail"; error: string };

export async function deliverOutbound(admin: SupabaseClient, outboundId: string, attempt: number): Promise<JobOutcome> {
  const { data: o, error } = await admin
    .from("outbound_messages")
    .select("id, workspace_id, conversation_id, message_id, origin, kind, payload, status, override_by, wamid, conversations(window_expires_at, contacts(phone_e164), whatsapp_channels(phone_e164))")
    .eq("id", outboundId)
    .single();
  if (error) return { kind: "fail", error: `outbound: ${error.message}` };
  if (o.status === "sent") return { kind: "done", result: { already: true } };
  if (o.status === "blocked" || o.status === "failed") return { kind: "done", result: { status: o.status } };

  // Si quedó 'unknown' (timeout) y no llegó webhook, recién ahí reintentamos.
  if (o.status === "unknown" && attempt <= 2) {
    return { kind: "snooze", seconds: 60, note: "Esperando webhook de estado antes de reintentar" };
  }

  const conv = (Array.isArray(o.conversations) ? o.conversations[0] : o.conversations) as {
    window_expires_at: string | null;
    contacts: { phone_e164: string } | { phone_e164: string }[];
    whatsapp_channels: { phone_e164: string } | { phone_e164: string }[];
  };
  const to = (Array.isArray(conv.contacts) ? conv.contacts[0] : conv.contacts).phone_e164;
  const from = (Array.isArray(conv.whatsapp_channels) ? conv.whatsapp_channels[0] : conv.whatsapp_channels).phone_e164;
  const body = o.payload as YCloudSendBody;

  // Re-chequeo de política al entregar: la ventana pudo cerrarse desde que se encoló.
  if (body.type !== "template" && !o.override_by && !computeWindow(conv.window_expires_at).open) {
    await markBlocked(admin, o, "Ventana de 24h cerrada al momento de enviar");
    return { kind: "done", result: { blocked: "window_closed" } };
  }
  if ((o.origin === "bot" || o.origin === "clarification") && body.type === "text" && !checkBotOutput(body.text.body).ok) {
    await markBlocked(admin, o, "Guardrail de precios");
    return { kind: "done", result: { blocked: "guardrail" } };
  }

  if (serverEnv().WHATSAPP_SEND_MODE === "dry_run") {
    const wamid = `dryrun.${o.id}`;
    await admin.from("outbound_messages").update({ status: "sent", wamid, sent_at: new Date().toISOString(), attempts: attempt }).eq("id", o.id);
    await admin.from("messages").update({ status: "sent", wamid }).eq("id", o.message_id);
    await logEvent(admin, { workspaceId: o.workspace_id, type: "whatsapp.send.dry_run", entity: "outbound", entityId: o.id, data: { to, body } });
    return { kind: "done", result: { dryRun: true, wamid } };
  }

  const { secret: apiKey } = await getIntegration(admin, o.workspace_id, "ycloud");
  await admin.from("outbound_messages").update({ status: "sending", attempts: attempt }).eq("id", o.id);
  try {
    const r = await sendDirectly(apiKey, { from, to, externalId: o.id, body });
    await admin
      .from("outbound_messages")
      .update({ status: "sent", ycloud_id: r.id, wamid: r.wamid ?? null, sent_at: new Date().toISOString() })
      .eq("id", o.id);
    await admin.from("messages").update({ status: r.status ?? "accepted", ycloud_id: r.id, wamid: r.wamid ?? null }).eq("id", o.message_id);
    return { kind: "done", result: { ycloudId: r.id, wamid: r.wamid ?? null } };
  } catch (e) {
    const err = e instanceof YCloudError ? e : new YCloudError(String(e), 0, null, null, null);
    if (err.retryable) {
      // Puede haberse enviado igual (timeout): no reintentar a ciegas.
      await admin.from("outbound_messages").update({ status: err.status === 429 ? "queued" : "unknown", error_message: err.message }).eq("id", o.id);
      return { kind: "retry", error: err.message, inSeconds: err.retryAfterSec ?? undefined };
    }
    const code = err.whatsappCode !== null ? String(err.whatsappCode) : err.code;
    await admin.from("outbound_messages").update({ status: "failed", error_code: code, error_message: err.message }).eq("id", o.id);
    await admin.from("messages").update({ status: "failed", error_code: code, error_message: err.message }).eq("id", o.message_id);
    if (code === "131047") {
      await admin.from("conversations").update({ window_expires_at: new Date().toISOString() }).eq("id", o.conversation_id);
    }
    await logEvent(admin, { workspaceId: o.workspace_id, type: "whatsapp.send.failed", entity: "outbound", entityId: o.id, level: "error", data: { code, message: err.message } });
    return { kind: "done", result: { failed: code } };
  }
}

async function markBlocked(admin: SupabaseClient, o: { id: string; message_id: string | null; workspace_id: string; conversation_id: string }, reason: string) {
  await admin.from("outbound_messages").update({ status: "blocked", block_reason: reason }).eq("id", o.id);
  if (o.message_id) await admin.from("messages").update({ status: "failed", error_message: reason }).eq("id", o.message_id);
  await logEvent(admin, { workspaceId: o.workspace_id, type: "whatsapp.send_blocked", entity: "conversation", entityId: o.conversation_id, level: "warn", data: { outbound_id: o.id, reason } });
}
