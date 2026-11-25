// Máquina de estados de la conversación (BRIEF §3). Pura.

export type ConvStatus =
  | "ia_activa"
  | "humano_activo"
  | "handoff_pendiente"
  | "esperando_cliente"
  | "pedido_en_cotizacion"
  | "pausada"
  | "cerrada";

export type ConvEvent =
  | { type: "inbound_batch" }
  | { type: "bot_replied"; expectsAnswer: boolean }
  | { type: "request_registered" }
  | { type: "handoff" }
  | { type: "human_took_over" }
  | { type: "human_released"; hasOpenRequest: boolean }
  | { type: "quote_sent" }
  | { type: "customer_replied_to_quote" }
  | { type: "paused" }
  | { type: "closed" };

export const STATUS_LABEL: Record<ConvStatus, string> = {
  ia_activa: "IA activa",
  humano_activo: "Humano activo",
  handoff_pendiente: "Handoff pendiente",
  esperando_cliente: "Esperando cliente",
  pedido_en_cotizacion: "Pedido en cotización",
  pausada: "Pausada",
  cerrada: "Cerrada",
};

/** ¿Puede responder el bot? Requiere IA encendida y un estado "de bot". */
export function botMayReply(status: ConvStatus, aiEnabled: boolean): boolean {
  return aiEnabled && (status === "ia_activa" || status === "esperando_cliente" || status === "pedido_en_cotizacion");
}

export function transition(status: ConvStatus, event: ConvEvent): ConvStatus {
  switch (event.type) {
    case "inbound_batch":
      return status === "cerrada" || status === "esperando_cliente" ? "ia_activa" : status;
    case "bot_replied":
      if (status === "pedido_en_cotizacion") return status;
      return event.expectsAnswer ? "esperando_cliente" : status === "esperando_cliente" ? "ia_activa" : status;
    case "request_registered":
      return status === "humano_activo" || status === "handoff_pendiente" ? status : "pedido_en_cotizacion";
    case "handoff":
    case "customer_replied_to_quote":
      return "handoff_pendiente";
    case "human_took_over":
      return "humano_activo";
    case "human_released":
      return event.hasOpenRequest ? "pedido_en_cotizacion" : "ia_activa";
    case "quote_sent":
      return status === "humano_activo" ? status : "esperando_cliente";
    case "paused":
      return "pausada";
    case "closed":
      return "cerrada";
  }
}
