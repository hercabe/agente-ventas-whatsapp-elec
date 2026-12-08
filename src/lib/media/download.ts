import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getIntegration } from "@/lib/integrations/store";
import { downloadMedia, MediaTooLargeError } from "@/lib/ycloud/client";
import { MAX_MEDIA_BYTES, safeExtension, storageContentType } from "@/lib/media/safe-types";
import type { JobOutcome } from "@/lib/whatsapp/deliver";
import { enqueueJob } from "@/lib/jobs/queue";

// Job "media.download": baja la media de YCloud (el link expira) y la guarda en Storage.
export async function handleMediaDownload(admin: SupabaseClient, payload: { messageId: string }): Promise<JobOutcome> {
  const { data: m, error } = await admin.from("messages").select("id, workspace_id, conversation_id, media").eq("id", payload.messageId).single();
  if (error) return { kind: "fail", error: error.message };
  const media = (m.media ?? {}) as Record<string, unknown>;
  if (media.status === "stored") return { kind: "done", result: { already: true } };
  if (!media.ycloud_link) return { kind: "fail", error: "Mensaje sin link de media" };

  let apiKey = "";
  try {
    apiKey = (await getIntegration(admin, m.workspace_id, "ycloud")).secret;
  } catch {
    // sin integración: se intenta el link firmado sin auth
  }
  let downloaded: Awaited<ReturnType<typeof downloadMedia>>;
  try {
    downloaded = await downloadMedia(String(media.ycloud_link), apiKey, MAX_MEDIA_BYTES);
  } catch (e) {
    if (!(e instanceof MediaTooLargeError)) throw e;
    // Terminal: no se guarda ni se procesa (evita gasto de IA/memoria). "failed" destraba el buffer del bot.
    await admin.from("messages").update({ media: { ...media, status: "failed", process_error: e.message } }).eq("id", m.id);
    return { kind: "done", result: { skipped: "too_large" } };
  }
  const { bytes, contentType } = downloaded;
  const mime = (media.mime as string | null) ?? contentType ?? "application/octet-stream";
  const ext = safeExtension(mime, typeof media.filename === "string" ? media.filename : null);
  const path = `${m.workspace_id}/${m.conversation_id}/${m.id}.${ext}`;
  // El Content-Type guardado sale de la lista blanca (HTML/SVG/etc. quedan como descarga); `mime` original se conserva en el mensaje.
  const { error: upErr } = await admin.storage.from("wa-media").upload(path, bytes, { contentType: storageContentType(mime), upsert: true });
  if (upErr) return { kind: "retry", error: `Storage: ${upErr.message}` };

  await admin
    .from("messages")
    .update({ media: { ...media, storage_path: path, size: bytes.byteLength, status: "stored", mime } })
    .eq("id", m.id);
  await enqueueJob(admin, { workspaceId: m.workspace_id, type: "media.process", payload: { messageId: m.id }, idempotencyKey: `media-process:${m.id}`, maxAttempts: 3 });
  return { kind: "done", result: { path } };
}
