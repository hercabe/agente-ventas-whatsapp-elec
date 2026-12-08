// Normaliza eventos de webhook de YCloud a un formato interno único.
import { normalizePhone } from "../whatsapp/phone";
import type { YCloudEventEnvelope, YCloudInboundMessage, YCloudMedia, YCloudMessage } from "./types";

export type NormalizedMedia = {
  ycloud_link: string | null;
  ycloud_media_id: string | null;
  mime: string | null;
  filename: string | null;
  caption: string | null;
  sha256: string | null;
  status: "pending";
};

export type NormalizedInteractive =
  | { kind: "button_reply" | "list_reply"; id: string; title: string }
  | { kind: "template_button"; id: string | null; title: string }
  | { kind: "reaction"; reaction_to: string; emoji: string | null };

export type NormalizedMessage = {
  from: string;
  to: string;
  profile_name: string | null;
  wamid: string;
  ycloud_id: string;
  type: string;
  text: string | null;
  media: NormalizedMedia | null;
  interactive: NormalizedInteractive | null;
  reply_to_wamid: string | null;
  sent_at: string | null;
};

export type NormalizedEvent =
  | { kind: "inbound"; eventId: string; type: string; msg: NormalizedMessage }
  | { kind: "echo"; eventId: string; type: string; msg: NormalizedMessage }
  | {
      kind: "status";
      eventId: string;
      wamid: string | null;
      ycloudId: string | null;
      externalId: string | null;
      status: string;
      errorCode: string | null;
      errorMessage: string | null;
    }
  | { kind: "template"; eventId: string; name: string; language: string; status: string; reason: string | null; ycloudId: string | null; wabaId: string | null }
  | { kind: "ignored"; eventId: string; type: string };

const MEDIA_TYPES = ["image", "audio", "video", "document", "sticker"] as const;

function media(m: YCloudMedia | undefined): NormalizedMedia | null {
  if (!m) return null;
  return {
    ycloud_link: m.link ?? null,
    ycloud_media_id: m.id ?? null,
    mime: m.mime_type ?? null,
    filename: m.filename ?? null,
    caption: m.caption ?? null,
    sha256: m.sha256 ?? null,
    status: "pending",
  };
}

function base(m: YCloudInboundMessage | YCloudMessage, profile: string | null): NormalizedMessage {
  return {
    from: normalizePhone(m.from),
    to: normalizePhone(m.to),
    profile_name: profile,
    wamid: m.wamid ?? "",
    ycloud_id: m.id,
    type: m.type,
    text: null,
    media: null,
    interactive: null,
    reply_to_wamid: null,
    sent_at: m.sendTime ?? null,
  };
}

export function normalizeInboundMessage(m: YCloudInboundMessage): NormalizedMessage {
  const out = base(m, m.customerProfile?.name ?? null);
  out.reply_to_wamid = m.context?.id ?? null;
  switch (m.type) {
    case "text":
      out.text = m.text?.body ?? "";
      break;
    case "interactive": {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      if (r) {
        out.interactive = { kind: m.interactive?.button_reply ? "button_reply" : "list_reply", id: r.id, title: r.title };
        out.text = r.title;
      }
      break;
    }
    case "button":
      // Quick reply de un template.
      out.interactive = { kind: "template_button", id: m.button?.payload ?? null, title: m.button?.text ?? "" };
      out.text = m.button?.text ?? null;
      break;
    case "reaction":
      out.interactive = { kind: "reaction", reaction_to: m.reaction?.message_id ?? "", emoji: m.reaction?.emoji ?? null };
      out.text = m.reaction?.emoji ?? null;
      break;
    case "location":
      if (m.location) {
        out.text = `📍 ${m.location.name ?? ""} ${m.location.address ?? ""} (${m.location.latitude}, ${m.location.longitude})`.replace(/\s+/g, " ").trim();
      }
      break;
    default:
      if ((MEDIA_TYPES as readonly string[]).includes(m.type)) {
        const md = media(m[m.type as (typeof MEDIA_TYPES)[number]]);
        out.media = md;
        out.text = md?.caption ?? null;
      }
  }
  return out;
}

export function normalizeEcho(m: YCloudMessage): NormalizedMessage {
  const out = base(m, null);
  if (m.type === "text") out.text = m.text?.body ?? "";
  else if ((MEDIA_TYPES as readonly string[]).includes(m.type)) {
    const md = media((m as Record<string, unknown>)[m.type] as YCloudMedia | undefined);
    out.media = md;
    out.text = md?.caption ?? null;
  }
  return out;
}

export function normalizeYCloudEvent(evt: YCloudEventEnvelope): NormalizedEvent {
  switch (evt.type) {
    case "whatsapp.inbound_message.received":
      if (!evt.whatsappInboundMessage) break;
      return { kind: "inbound", eventId: evt.id, type: evt.type, msg: normalizeInboundMessage(evt.whatsappInboundMessage) };
    case "whatsapp.smb.message.echoes":
    case "whatsapp.smb.message.created":
      if (!evt.whatsappMessage) break;
      return { kind: "echo", eventId: evt.id, type: evt.type, msg: normalizeEcho(evt.whatsappMessage) };
    case "whatsapp.message.updated": {
      const m = evt.whatsappMessage;
      if (!m) break;
      const code = m.errorCode ?? (m.whatsappApiError?.code !== undefined ? String(m.whatsappApiError.code) : null);
      return {
        kind: "status",
        eventId: evt.id,
        wamid: m.wamid ?? null,
        ycloudId: m.id ?? null,
        externalId: m.externalId ?? null,
        status: m.status ?? "unknown",
        errorCode: code,
        errorMessage: m.errorMessage ?? m.whatsappApiError?.message ?? null,
      };
    }
    case "whatsapp.template.reviewed":
    case "whatsapp.template.category_updated":
    case "whatsapp.template.quality_updated": {
      const t = evt.whatsappTemplate;
      if (!t) break;
      return { kind: "template", eventId: evt.id, name: t.name, language: t.language, status: t.status, reason: t.reason ?? null, ycloudId: t.id ?? null, wabaId: t.wabaId ?? null };
    }
  }
  return { kind: "ignored", eventId: evt.id, type: evt.type };
}
