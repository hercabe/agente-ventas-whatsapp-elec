import { type NextRequest } from "next/server";
import { decryptSecret, type Sealed } from "@/lib/crypto/secrets";
import { requireEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyYCloudSignature } from "@/lib/ycloud/signature";
import { normalizeYCloudEvent } from "@/lib/ycloud/normalize";
import type { YCloudEventEnvelope } from "@/lib/ycloud/types";
import { afterInbound } from "@/lib/whatsapp/inbound";
import { statusFromWabaMap } from "@/lib/whatsapp/template-status";
import "@/lib/agent/register"; // registra los hooks del bot (buffer)

// Webhook de YCloud. Responde rápido (< 6 s): solo valida, persiste (RPC atómica) y encola.
// Los reintentos de YCloud se deduplican por event.id y por wamid.
export const maxDuration = 30;

export async function POST(request: NextRequest, ctx: RouteContext<"/api/webhooks/ycloud/[endpointKey]">) {
  const { endpointKey } = await ctx.params;
  const raw = await request.text();
  const admin = createAdminClient();

  const { data: channel } = await admin
    .from("whatsapp_channels")
    .select("id, workspace_id, active, webhook_secret_sealed")
    .eq("webhook_endpoint_key", endpointKey)
    .maybeSingle();
  if (!channel || !channel.active || !channel.webhook_secret_sealed) {
    return new Response("not found", { status: 404 });
  }

  const secret = decryptSecret(channel.webhook_secret_sealed as Sealed, requireEnv("APP_ENCRYPTION_KEY"));
  const sig = verifyYCloudSignature(raw, request.headers.get("ycloud-signature"), secret);
  if (!sig.ok) return new Response(`invalid signature: ${sig.reason}`, { status: 401 });

  let evt: YCloudEventEnvelope;
  try {
    evt = JSON.parse(raw) as YCloudEventEnvelope;
  } catch {
    return new Response("bad json", { status: 400 });
  }
  const e = normalizeYCloudEvent(evt);

  try {
    switch (e.kind) {
      case "inbound": {
        const { data, error } = await admin.rpc("ingest_whatsapp_inbound", {
          p_channel_id: channel.id,
          p_event_id: e.eventId,
          p_event_type: e.type,
          p_payload: evt,
          p_msg: e.msg,
        });
        if (error) throw new Error(error.message);
        const r = (data as { duplicate: boolean; workspace_id: string; contact_id: string; conversation_id: string; message_id: string; new_contact: boolean }[])[0];
        if (!r.duplicate) {
          await afterInbound(admin, {
            workspaceId: r.workspace_id,
            conversationId: r.conversation_id,
            contactId: r.contact_id,
            messageId: r.message_id,
            newContact: r.new_contact,
            msg: e.msg,
          });
        }
        break;
      }
      case "echo": {
        const { data: settings } = await admin.from("agent_settings").select("auto_pause_on_phone_reply").eq("workspace_id", channel.workspace_id).maybeSingle();
        const { error } = await admin.rpc("ingest_whatsapp_echo", {
          p_channel_id: channel.id,
          p_event_id: e.eventId,
          p_event_type: e.type,
          p_payload: evt,
          p_msg: e.msg,
          p_pause_ai: settings?.auto_pause_on_phone_reply ?? true,
        });
        if (error) throw new Error(error.message);
        break;
      }
      case "status": {
        const { error } = await admin.rpc("apply_message_status", {
          p_event_id: e.eventId,
          p_payload: evt,
          p_wamid: e.wamid,
          p_ycloud_id: e.ycloudId,
          p_external_id: e.externalId,
          p_status: e.status,
          p_error_code: e.errorCode,
          p_error_message: e.errorMessage,
        });
        if (error) throw new Error(error.message);
        break;
      }
      case "template": {
        // Con varios números en distintas cuentas de Meta, el aviso es de UNA cuenta: se guarda su estado
        // y `status` se recalcula combinando todas (aprobada solo si lo está en todas).
        const [{ data: tpl }, { data: chans }] = await Promise.all([
          admin.from("templates").select("status_by_waba").eq("workspace_id", channel.workspace_id).eq("name", e.name).eq("language", e.language).maybeSingle(),
          admin.from("whatsapp_channels").select("ycloud_waba_id").eq("workspace_id", channel.workspace_id).eq("active", true),
        ]);
        const wabaIds = [...new Set((chans ?? []).map((c) => c.ycloud_waba_id).filter((x): x is string => Boolean(x)))];
        const byWaba = { ...((tpl?.status_by_waba ?? {}) as Record<string, string>), ...(e.wabaId ? { [e.wabaId]: e.status } : {}) };
        const status = e.wabaId && wabaIds.length > 1 ? statusFromWabaMap(byWaba, wabaIds) : e.status;
        await admin
          .from("templates")
          .update({ status, status_by_waba: byWaba, rejection_reason: e.reason, ycloud_id: e.ycloudId, synced_at: new Date().toISOString() })
          .eq("workspace_id", channel.workspace_id)
          .eq("name", e.name)
          .eq("language", e.language);
        break;
      }
      case "ignored":
        break;
    }
  } catch (err) {
    console.error("[ycloud webhook]", e.kind, err);
    // 500 → YCloud reintenta (10s, 30s, 5m…); la ingesta es idempotente.
    return new Response("error", { status: 500 });
  }
  return Response.json({ ok: true });
}
