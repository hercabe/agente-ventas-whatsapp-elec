// Política de envío (pura): ventana de 24h + guardrail + reglas por origen.
// Se evalúa al encolar (sendMessage) y otra vez al entregar (deliver), porque
// la ventana puede cerrarse entre ambos momentos.
import { checkBotOutput } from "../agent/guardrails";
import type { WindowState } from "./window";

export type SendOrigin = "bot" | "human" | "quote" | "clarification" | "system";

export type OutgoingContent =
  | { type: "text"; body: string }
  | { type: "buttons"; body: string; buttons: { id: string; title: string }[]; footer?: string }
  | { type: "media"; mediaType: "image" | "document" | "audio" | "video"; link: string; caption?: string; filename?: string }
  | { type: "template"; name: string; language: string; bodyParams: string[]; buttonPayloads?: string[] };

export type PolicyDecision =
  | { action: "send"; override: boolean }
  | { action: "block"; reason: "window_closed" | "guardrail" | "missing_snapshot" | "invalid_content"; detail: string };

export function contentText(c: OutgoingContent): string {
  switch (c.type) {
    case "text":
      return c.body;
    case "buttons":
      return `${c.body}\n${c.buttons.map((b) => `[${b.title}]`).join(" ")}`;
    case "media":
      return c.caption ?? `[${c.mediaType}]`;
    case "template":
      return `[template ${c.name}] ${c.bodyParams.join(" | ")}`;
  }
}

export function validateContent(c: OutgoingContent): string | null {
  if (c.type === "text" && !c.body.trim()) return "Texto vacío";
  if (c.type === "text" && c.body.length > 4096) return "Texto mayor a 4096 caracteres";
  if (c.type === "buttons") {
    if (c.buttons.length < 1 || c.buttons.length > 3) return "Entre 1 y 3 botones";
    if (c.buttons.some((b) => b.title.length > 20 || b.id.length > 256)) return "Título de botón ≤ 20 caracteres";
    if (c.body.length > 1024) return "Cuerpo de botones ≤ 1024 caracteres";
  }
  return null;
}

export function decideSend(args: {
  origin: SendOrigin;
  content: OutgoingContent;
  window: WindowState;
  override?: { byAdmin: boolean; reason: string } | null;
  hasApprovedSnapshot?: boolean;
}): PolicyDecision {
  const invalid = validateContent(args.content);
  if (invalid) return { action: "block", reason: "invalid_content", detail: invalid };

  if (args.origin === "quote" && !args.hasApprovedSnapshot) {
    return { action: "block", reason: "missing_snapshot", detail: "Un presupuesto solo se envía desde un snapshot aprobado" };
  }

  // Guardrail duro para todo lo que genera una IA.
  if (args.origin === "bot" || args.origin === "clarification") {
    const g = checkBotOutput(contentText(args.content));
    if (!g.ok) return { action: "block", reason: "guardrail", detail: g.violations.map((v) => `${v.rule}: "${v.match}"`).join(", ") };
  }

  // Templates siempre permitidos; contenido libre solo con ventana abierta.
  if (args.content.type !== "template" && !args.window.open) {
    if (args.origin === "human" && args.override?.byAdmin && args.override.reason.trim().length >= 5) {
      return { action: "send", override: true };
    }
    return { action: "block", reason: "window_closed", detail: "Ventana de 24h cerrada: solo templates aprobados" };
  }
  return { action: "send", override: false };
}

/** Convierte el contenido interno al cuerpo de YCloud. */
export function toYCloudBody(c: OutgoingContent) {
  switch (c.type) {
    case "text":
      return { type: "text" as const, text: { body: c.body } };
    case "buttons":
      return {
        type: "interactive" as const,
        interactive: {
          type: "button" as const,
          body: { text: c.body },
          ...(c.footer ? { footer: { text: c.footer } } : {}),
          action: { buttons: c.buttons.map((b) => ({ type: "reply" as const, reply: { id: b.id, title: b.title } })) },
        },
      };
    case "media":
      if (c.mediaType === "document") return { type: "document" as const, document: { link: c.link, filename: c.filename, caption: c.caption } };
      if (c.mediaType === "image") return { type: "image" as const, image: { link: c.link, caption: c.caption } };
      if (c.mediaType === "video") return { type: "video" as const, video: { link: c.link, caption: c.caption } };
      return { type: "audio" as const, audio: { link: c.link } };
    case "template":
      return {
        type: "template" as const,
        template: {
          name: c.name,
          language: { code: c.language },
          components: [
            ...(c.bodyParams.length ? [{ type: "body" as const, parameters: c.bodyParams.map((text) => ({ type: "text" as const, text })) }] : []),
            ...(c.buttonPayloads ?? []).map((payload, i) => ({
              type: "button" as const,
              sub_type: "quick_reply",
              index: String(i),
              parameters: [{ type: "payload" as never, payload } as never],
            })),
          ],
        },
      };
  }
}
