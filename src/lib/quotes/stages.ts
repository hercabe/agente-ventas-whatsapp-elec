// Etapas comerciales que mueve el humano (BRIEF §9). Puro: lo usan componentes cliente y servidor.

export const STAGE_TRANSITIONS: Record<string, readonly string[]> = {
  enviado: ["en_negociacion", "aceptado", "ganado", "perdido"],
  en_negociacion: ["aceptado", "ganado", "perdido"],
  aceptado: ["ganado", "perdido", "en_negociacion"],
};

export const STAGE_LABELS: Record<string, string> = {
  en_negociacion: "Negociación",
  aceptado: "Aceptado (falta pago/entrega)",
  ganado: "Ganado",
  perdido: "Perdido",
};

export const canMoveStage = (from: string | null | undefined, to: string) => Boolean(from && STAGE_TRANSITIONS[from]?.includes(to));
