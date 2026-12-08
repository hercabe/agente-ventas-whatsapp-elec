"use server";

import { refresh } from "next/cache";
import { audit } from "@/lib/audit";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendMessage } from "@/lib/whatsapp/send";
import { formatCuit, isValidCuit } from "@/lib/agent/qualification";
import { FALLBACK_MIME, safeExtension, storageContentType } from "@/lib/media/safe-types";

export type InboxState = { ok: boolean; message: string } | undefined;
const fail = (e: unknown): InboxState => ({ ok: false, message: e instanceof ForbiddenError || e instanceof Error ? e.message : "Error inesperado" });

async function ownConversation(workspaceId: string, conversationId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("conversations").select("id, workspace_id, contact_id, status, ai_enabled").eq("id", conversationId).eq("workspace_id", workspaceId).maybeSingle();
  if (!data) throw new Error("Conversación no encontrada");
  return { admin, conv: data };
}

/** Mensaje del humano desde el dashboard. Fuera de ventana: solo template, salvo override admin. */
export async function sendHumanMessage(_: InboxState, fd: FormData): Promise<InboxState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const { admin, conv } = await ownConversation(m.workspaceId, String(fd.get("conversationId")));
    const body = String(fd.get("text") ?? "").trim();
    const file = fd.get("file");
    const overrideReason = String(fd.get("overrideReason") ?? "").trim();
    const override = fd.get("override") === "on" ? { byAdmin: m.role === "admin", reason: overrideReason } : null;
    const key = `human:${m.id}:${String(fd.get("nonce") ?? Date.now())}`;

    let result;
    if (file instanceof File && file.size > 0) {
      const contentType = storageContentType(file.type);
      if (contentType === FALLBACK_MIME) return { ok: false, message: "Tipo de archivo no admitido por WhatsApp (usá imagen, audio, video, PDF, Word, Excel, PowerPoint o texto)." };
      const path = `${m.workspaceId}/${conv.id}/out-${Date.now()}.${safeExtension(contentType, file.name)}`;
      const { error: upErr } = await admin.storage.from("wa-media").upload(path, await file.arrayBuffer(), { contentType });
      if (upErr) throw new Error(`No se pudo subir el archivo: ${upErr.message}`);
      const { data: signed } = await admin.storage.from("wa-media").createSignedUrl(path, 7 * 24 * 3600);
      const mediaType = contentType.startsWith("image/") ? "image" : contentType.startsWith("audio/") ? "audio" : contentType.startsWith("video/") ? "video" : "document";
      result = await sendMessage(admin, {
        conversationId: conv.id,
        origin: "human",
        content: { type: "media", mediaType, link: signed!.signedUrl, caption: body || undefined, filename: file.name },
        idempotencyKey: key,
        actorId: m.id,
        override,
      });
    } else {
      if (!body) return { ok: false, message: "Escribí un mensaje." };
      result = await sendMessage(admin, { conversationId: conv.id, origin: "human", content: { type: "text", body }, idempotencyKey: key, actorId: m.id, override });
    }
    if (result.status === "blocked") return { ok: false, message: result.detail };

    // Responder desde el dashboard toma la conversación (la IA se apaga).
    if (conv.ai_enabled || conv.status !== "humano_activo") {
      await admin.from("conversations").update({ ai_enabled: false, status: "humano_activo", assigned_to: m.id }).eq("id", conv.id);
    }
    refresh();
    return { ok: true, message: result.override ? "Enviado con override (auditado)." : "Enviado." };
  } catch (e) {
    return fail(e);
  }
}

export async function sendTemplateMessage(_: InboxState, fd: FormData): Promise<InboxState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const { admin, conv } = await ownConversation(m.workspaceId, String(fd.get("conversationId")));
    const { data: tpl } = await admin.from("templates").select("name, language, components, status").eq("id", String(fd.get("templateId"))).eq("workspace_id", m.workspaceId).single();
    if (!tpl || tpl.status !== "APPROVED") return { ok: false, message: "Template no aprobado." };
    const params = fd.getAll("param").map((p) => String(p).trim());
    if (params.some((p) => !p)) return { ok: false, message: "Completá todas las variables del template." };
    const r = await sendMessage(admin, {
      conversationId: conv.id,
      origin: "human",
      content: { type: "template", name: tpl.name, language: tpl.language, bodyParams: params },
      idempotencyKey: `human-tpl:${m.id}:${String(fd.get("nonce") ?? Date.now())}`,
      actorId: m.id,
    });
    if (r.status === "blocked") return { ok: false, message: r.detail };
    refresh();
    return { ok: true, message: "Template enviado." };
  } catch (e) {
    return fail(e);
  }
}

export async function addNote(_: InboxState, fd: FormData): Promise<InboxState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const { admin, conv } = await ownConversation(m.workspaceId, String(fd.get("conversationId")));
    const text = String(fd.get("text") ?? "").trim();
    if (!text) return { ok: false, message: "La nota está vacía." };
    await admin.from("messages").insert({ workspace_id: m.workspaceId, conversation_id: conv.id, kind: "note", direction: "internal", source: "human_dashboard", type: "note", text, created_by: m.id });
    refresh();
    return { ok: true, message: "Nota agregada." };
  } catch (e) {
    return fail(e);
  }
}

type ConvAction = "ai_on" | "ai_off" | "take" | "release" | "handoff" | "close" | "pause";

export async function conversationAction(_: InboxState, fd: FormData): Promise<InboxState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const { admin, conv } = await ownConversation(m.workspaceId, String(fd.get("conversationId")));
    const action = String(fd.get("action")) as ConvAction;
    const { count: openRequests } = await admin
      .from("quote_requests")
      .select("id", { count: "exact", head: true })
      .eq("contact_id", conv.contact_id)
      .in("estado", ["pendiente_cotizar", "en_cotizacion", "cotizado"]);
    const patch: Record<string, unknown> = {
      ai_on: { ai_enabled: true, status: (openRequests ?? 0) > 0 ? "pedido_en_cotizacion" : "ia_activa", handoff_reason: null },
      ai_off: { ai_enabled: false, status: "humano_activo", assigned_to: m.id },
      take: { ai_enabled: false, status: "humano_activo", assigned_to: m.id },
      release: { ai_enabled: true, status: (openRequests ?? 0) > 0 ? "pedido_en_cotizacion" : "ia_activa", assigned_to: null, handoff_reason: null },
      handoff: { ai_enabled: false, status: "handoff_pendiente", handoff_reason: String(fd.get("reason") ?? "Derivado manualmente") },
      close: { status: "cerrada", unread_count: 0 },
      pause: { ai_enabled: false, status: "pausada" },
    }[action];
    if (!patch) return { ok: false, message: "Acción inválida" };
    await admin.from("conversations").update(patch).eq("id", conv.id);
    const labels: Record<ConvAction, string> = { ai_on: "IA encendida", ai_off: "IA apagada", take: "Tomada por un humano", release: "Devuelta a la IA", handoff: "Derivada a humano", close: "Conversación cerrada", pause: "Conversación pausada" };
    await admin.from("messages").insert({ workspace_id: m.workspaceId, conversation_id: conv.id, kind: "event", direction: "internal", source: "system", type: "event", text: `${labels[action]} (${m.email ?? "usuario"})`, created_by: m.id });
    await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: `conversation.${action}`, entity: "conversation", entityId: conv.id });
    refresh();
    return { ok: true, message: labels[action] };
  } catch (e) {
    return fail(e);
  }
}

export async function markRead(conversationId: string) {
  const m = await requireRole(["admin", "vendedor", "viewer"]);
  const admin = createAdminClient();
  await admin.from("conversations").update({ unread_count: 0 }).eq("id", conversationId).eq("workspace_id", m.workspaceId);
}

export async function updateContact(_: InboxState, fd: FormData): Promise<InboxState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const admin = createAdminClient();
    const contactId = String(fd.get("contactId"));
    const cuit = String(fd.get("cuit") ?? "").trim();
    if (cuit && !isValidCuit(cuit)) return { ok: false, message: "CUIT inválido." };
    const tipo = String(fd.get("tipo_cliente") ?? "");
    const patch = {
      nombre: String(fd.get("nombre") ?? "").trim() || null,
      tipo_cliente: ["consumidor_final", "empresa", "electricista"].includes(tipo) ? tipo : null,
      razon_social: String(fd.get("razon_social") ?? "").trim() || null,
      cuit: cuit ? formatCuit(cuit) : null,
      tags: String(fd.get("tags") ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
      notas: String(fd.get("notas") ?? "").trim() || null,
    };
    const { error } = await admin.from("contacts").update(patch).eq("id", contactId).eq("workspace_id", m.workspaceId);
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, message: "Ficha actualizada." };
  } catch (e) {
    return fail(e);
  }
}
