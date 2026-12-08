// Tipos de archivo que se guardan en el bucket `wa-media` con su Content-Type real.
// Son los que admite WhatsApp (+ csv). Cualquier otro (text/html, image/svg+xml, xml, js…)
// se guarda como application/octet-stream: el navegador lo descarga en vez de renderizarlo,
// así un "documento" HTML/SVG enviado por un desconocido no se ejecuta al abrirlo desde el inbox.
// Mantener en sincronía con `allowed_mime_types` del bucket (migración 20261208000200).

export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "video/3gpp": "3gp",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

export const SAFE_MIME_TYPES = Object.keys(EXT_BY_MIME);
export const FALLBACK_MIME = "application/octet-stream";

/** MIME base en minúsculas, sin parámetros ("audio/ogg; codecs=opus" → "audio/ogg"). */
export function baseMime(mime: string | null | undefined): string {
  return (mime ?? "").split(";")[0].trim().toLowerCase();
}

/** Content-Type con el que se guarda en Storage: el real si está en la lista blanca, si no octet-stream. */
export function storageContentType(mime: string | null | undefined): string {
  const m = baseMime(mime);
  return m in EXT_BY_MIME ? m : FALLBACK_MIME;
}

/** Extensión segura para el path: la del MIME conocido o, si no, la del nombre de archivo saneada. */
export function safeExtension(mime: string | null | undefined, filename?: string | null): string {
  const known = EXT_BY_MIME[baseMime(mime)];
  if (known) return known;
  const fromName = typeof filename === "string" && filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
  return /^[a-z0-9]{1,8}$/.test(fromName) ? fromName : "bin";
}
