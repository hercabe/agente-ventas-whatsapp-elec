import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getIntegration } from "@/lib/integrations/store";
import { downloadMedia } from "@/lib/ycloud/client";
import type { JobOutcome } from "@/lib/whatsapp/deliver";
import { enqueueJob } from "@/lib/jobs/queue";

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel": "xls",
  "text/csv": "csv",
  "video/mp4": "mp4",
};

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
  const { bytes, contentType } = await downloadMedia(String(media.ycloud_link), apiKey);
  const mime = (media.mime as string | null) ?? contentType ?? "application/octet-stream";
  const ext = EXT[mime.split(";")[0]] ?? (typeof media.filename === "string" && media.filename.includes(".") ? media.filename.split(".").pop() : "bin");
  const path = `${m.workspace_id}/${m.conversation_id}/${m.id}.${ext}`;
  const { error: upErr } = await admin.storage.from("wa-media").upload(path, bytes, { contentType: mime, upsert: true });
  if (upErr) return { kind: "retry", error: `Storage: ${upErr.message}` };

  await admin
    .from("messages")
    .update({ media: { ...media, storage_path: path, size: bytes.byteLength, status: "stored", mime } })
    .eq("id", m.id);
  await enqueueJob(admin, { workspaceId: m.workspace_id, type: "media.process", payload: { messageId: m.id }, idempotencyKey: `media-process:${m.id}`, maxAttempts: 3 });
  return { kind: "done", result: { path } };
}
