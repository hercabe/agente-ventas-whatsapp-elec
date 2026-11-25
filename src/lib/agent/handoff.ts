// Disparadores de derivación a humano (BRIEF §3), determinísticos sobre el análisis.
import type { BatchAnalysis } from "./analysis";

export type HandoffDecision = { handoff: false } | { handoff: true; reason: string };

export function decideHandoff(
  a: Pick<BatchAnalysis, "intent" | "intents_secundarias" | "sentimiento">,
  ctx: { quoteSentAndOpen: boolean; consecutiveErrors?: number; guardrailBlocks?: number },
): HandoffDecision {
  const all = new Set([a.intent, ...a.intents_secundarias]);
  if (all.has("pedir_humano")) return { handoff: true, reason: "El cliente pidió hablar con una persona" };
  if (all.has("reclamo") || a.sentimiento === "enojado") return { handoff: true, reason: "Reclamo o cliente enojado" };
  if (all.has("negociacion")) return { handoff: true, reason: "Negociación de precio" };
  if (all.has("tecnica_instalacion")) return { handoff: true, reason: "Consulta técnica de instalación" };
  if (ctx.quoteSentAndOpen && all.has("respuesta_presupuesto")) return { handoff: true, reason: "Respuesta del cliente a un presupuesto enviado" };
  if ((ctx.consecutiveErrors ?? 0) >= 2) return { handoff: true, reason: "Errores repetidos de la IA" };
  if ((ctx.guardrailBlocks ?? 0) >= 2) return { handoff: true, reason: "La IA intentó dar precios repetidamente" };
  return { handoff: false };
}
