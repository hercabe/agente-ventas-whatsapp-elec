// Armado del texto combinado de un lote (pura): texto + audio transcripto + OCR + documentos.

export type BatchMessage = {
  id: string;
  type: string;
  text: string | null;
  media_text: string | null;
  media: { mime?: string | null; filename?: string | null; status?: string } | null;
  interactive: { kind?: string; id?: string | null; title?: string } | null;
  created_at: string;
};

const LABEL: Record<string, string> = {
  audio: "Audio transcripto",
  image: "Imagen (texto leído)",
  document: "Documento",
  video: "Video",
  sticker: "Sticker",
};

export function combineBatchText(messages: BatchMessage[]): string {
  return [...messages]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((m) => {
      if (m.type === "interactive" || m.type === "button") return `[Botón] ${m.interactive?.title ?? m.text ?? ""}`;
      if (m.type === "reaction") return `[Reacción] ${m.text ?? ""}`;
      if (m.media) {
        const parts = [`[${LABEL[m.type] ?? m.type}${m.media.filename ? `: ${m.media.filename}` : ""}]`];
        if (m.text) parts.push(`Texto: ${m.text}`);
        if (m.media_text) parts.push(m.media_text);
        else if (m.media.status === "failed") parts.push("(no se pudo leer el archivo)");
        return parts.join("\n");
      }
      return m.text ?? "";
    })
    .filter((s) => s.trim())
    .join("\n");
}

/** Último botón tocado en el lote (para la calificación sin LLM). */
export function lastInteractiveId(messages: BatchMessage[]): string | null {
  const withBtn = [...messages].reverse().find((m) => m.interactive?.id);
  return withBtn?.interactive?.id ?? null;
}
