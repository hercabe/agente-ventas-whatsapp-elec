import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readSheet } from "read-excel-file/node";
import { chat, transcribe } from "@/lib/openrouter/client";
import { recordRun } from "@/lib/openrouter/usage";
import { getIntegration } from "@/lib/integrations/store";
import { parseCsv } from "@/lib/catalog/csv";
import type { JobOutcome } from "@/lib/whatsapp/deliver";

// Job "media.process": convierte la media del cliente en texto para el buffer
//  audio → transcripción · imagen → lectura (OCR) · PDF → file-parser · xlsx/csv → parseo local.

const OCR_PROMPT =
  "Transcribí TODO el texto de esta imagen tal cual (es un pedido de materiales eléctricos, posiblemente una lista escrita a mano). Una línea por renglón, conservando cantidades y medidas. No interpretes ni completes. Si no hay texto, describí brevemente la imagen.";

const MAX_TEXT = 8000;

export async function handleMediaProcess(admin: SupabaseClient, payload: { messageId: string }): Promise<JobOutcome> {
  const { data: m, error } = await admin.from("messages").select("id, workspace_id, conversation_id, type, media, media_text").eq("id", payload.messageId).single();
  if (error) return { kind: "fail", error: error.message };
  const media = (m.media ?? {}) as { storage_path?: string; mime?: string; filename?: string; status?: string };
  if (media.status === "processed" || m.media_text) return { kind: "done", result: { already: true } };
  if (!media.storage_path) return { kind: "retry", error: "La media todavía no se descargó" };

  const setResult = async (text: string | null, status: "processed" | "failed", note?: string) => {
    await admin
      .from("messages")
      .update({ media_text: text ? text.slice(0, MAX_TEXT) : null, media: { ...media, status, ...(note ? { process_error: note } : {}) } })
      .eq("id", m.id);
  };

  const { data: file, error: dlErr } = await admin.storage.from("wa-media").download(media.storage_path);
  if (dlErr || !file) return { kind: "retry", error: `Storage: ${dlErr?.message}` };
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = (media.mime ?? "").split(";")[0];
  const filename = media.filename ?? media.storage_path.split("/").pop() ?? "archivo";

  // Planillas: sin LLM.
  if (mime.includes("spreadsheet") || mime.includes("excel") || /\.(xlsx|xls)$/i.test(filename)) {
    try {
      const rows = (await readSheet(bytes)) as unknown as unknown[][];
      await setResult(rows.map((r) => r.filter((c) => c !== null && c !== "").join(" | ")).filter(Boolean).join("\n"), "processed");
    } catch (e) {
      await setResult(null, "failed", (e as Error).message);
    }
    return { kind: "done" };
  }
  if (mime === "text/csv" || /\.csv$/i.test(filename)) {
    await setResult(parseCsv(bytes.toString("utf8")).map((r) => r.join(" | ")).join("\n"), "processed");
    return { kind: "done" };
  }

  let apiKey: string;
  try {
    apiKey = (await getIntegration(admin, m.workspace_id, "openrouter")).secret;
  } catch {
    await setResult(null, "failed", "OpenRouter no conectado");
    return { kind: "done" };
  }
  const { data: s } = await admin.from("agent_settings").select("models").eq("workspace_id", m.workspace_id).single();
  const models = (s?.models ?? {}) as { vision?: string; transcription?: string; fallbacks?: string[] };
  const base64 = bytes.toString("base64");

  try {
    if (m.type === "audio" || mime.startsWith("audio/")) {
      const format = mime.includes("ogg") ? "ogg" : mime.includes("mpeg") ? "mp3" : mime.includes("mp4") ? "m4a" : mime.split("/")[1] || "ogg";
      try {
        const r = await transcribe(apiKey, { model: models.transcription ?? "openai/whisper-1", data: base64, format, prompt: "Pedido de materiales eléctricos: cables, térmicas, disyuntores, cajas, caños." });
        await recordRun(admin, { workspaceId: m.workspace_id, conversationId: m.conversation_id, kind: "transcription", model: models.transcription, costUsd: r.cost ?? null, latencyMs: r.latencyMs, outcome: "ok" });
        await setResult(r.text, "processed");
      } catch {
        // Plan B: audio como input de un modelo multimodal (p.ej. Gemini).
        const r = await chat(apiKey, {
          model: models.vision ?? "google/gemini-2.5-flash",
          messages: [{ role: "user", content: [{ type: "text", text: "Transcribí este audio en español, literal." }, { type: "input_audio", input_audio: { data: base64, format } }] }],
        });
        await recordRun(admin, { workspaceId: m.workspace_id, conversationId: m.conversation_id, kind: "transcription", result: r, outcome: "fallback" });
        await setResult(r.message.content, "processed");
      }
    } else if (m.type === "image" || mime.startsWith("image/")) {
      const r = await chat(apiKey, {
        model: models.vision ?? "google/gemini-2.5-flash",
        fallbacks: models.fallbacks,
        temperature: 0,
        messages: [{ role: "user", content: [{ type: "text", text: OCR_PROMPT }, { type: "image_url", image_url: { url: `data:${mime || "image/jpeg"};base64,${base64}` } }] }],
      });
      await recordRun(admin, { workspaceId: m.workspace_id, conversationId: m.conversation_id, kind: "vision", result: r, outcome: "ok" });
      await setResult(r.message.content, "processed");
    } else if (mime === "application/pdf" || /\.pdf$/i.test(filename)) {
      const r = await chat(apiKey, {
        model: models.vision ?? "google/gemini-2.5-flash",
        temperature: 0,
        plugins: [{ id: "file-parser", pdf: { engine: "cloudflare-ai" } }],
        messages: [{ role: "user", content: [{ type: "text", text: "Transcribí el contenido de este PDF (pedido de materiales). Una línea por renglón, literal." }, { type: "file", file: { filename, file_data: `data:application/pdf;base64,${base64}` } }] }],
      });
      await recordRun(admin, { workspaceId: m.workspace_id, conversationId: m.conversation_id, kind: "pdf", result: r, outcome: "ok" });
      await setResult(r.message.content, "processed");
    } else {
      await setResult(null, "failed", `Tipo no soportado: ${mime || m.type}`);
    }
  } catch (e) {
    // Tras varios intentos marcamos 'failed' para no bloquear el buffer (que igual espera máx 3 min).
    await setResult(null, "failed", (e as Error).message);
  }
  return { kind: "done" };
}
