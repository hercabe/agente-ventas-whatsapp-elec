// Análisis estructurado de cada lote (BRIEF §4 "extracción preliminar"): intención,
// sentimiento, datos del cliente detectados y renglones crudos del pedido.

export const INTENTS = [
  "pedido",
  "agregado_pedido",
  "consulta_general",
  "estado_pedido",
  "respuesta_presupuesto",
  "reclamo",
  "negociacion",
  "tecnica_instalacion",
  "pedir_humano",
  "saludo",
  "datos_cliente",
  "otro",
] as const;

export type Intent = (typeof INTENTS)[number];

export type BatchAnalysis = {
  intent: Intent;
  intents_secundarias: Intent[];
  sentimiento: "positivo" | "neutral" | "negativo" | "enojado";
  nombre_detectado: string | null;
  tipo_detectado: "consumidor_final" | "empresa" | "electricista" | null;
  razon_social_detectada: string | null;
  cuit_detectado: string | null;
  renglones: { texto_cliente: string; cantidad: number | null; unidad: string | null; notas: string | null }[];
  dudas: string[];
  resumen: string;
};

export const ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "intent",
    "intents_secundarias",
    "sentimiento",
    "nombre_detectado",
    "tipo_detectado",
    "razon_social_detectada",
    "cuit_detectado",
    "renglones",
    "dudas",
    "resumen",
  ],
  properties: {
    intent: { type: "string", enum: [...INTENTS] },
    intents_secundarias: { type: "array", items: { type: "string", enum: [...INTENTS] } },
    sentimiento: { type: "string", enum: ["positivo", "neutral", "negativo", "enojado"] },
    nombre_detectado: { type: ["string", "null"] },
    tipo_detectado: { type: ["string", "null"], enum: ["consumidor_final", "empresa", "electricista", null] },
    razon_social_detectada: { type: ["string", "null"] },
    cuit_detectado: { type: ["string", "null"] },
    renglones: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["texto_cliente", "cantidad", "unidad", "notas"],
        properties: {
          texto_cliente: { type: "string", description: "El ítem tal cual lo pidió el cliente, sin la cantidad" },
          cantidad: { type: ["number", "null"] },
          unidad: { type: ["string", "null"], description: "m, rollo, caja, unidad…" },
          notas: { type: ["string", "null"] },
        },
      },
    },
    dudas: { type: "array", items: { type: "string" } },
    resumen: { type: "string", description: "Una línea para el equipo" },
  },
} as const;

export const ANALYSIS_SYSTEM_PROMPT = `Sos un analista de mensajes de WhatsApp de un negocio de materiales eléctricos (Argentina).
Recibís un LOTE de mensajes del cliente (texto, audios transcriptos, OCR de fotos de listas, contenido de PDF/planillas) y el contexto reciente.
Devolvé SOLO el JSON pedido.
Reglas:
- "renglones": cada producto pedido, con texto_cliente TAL CUAL (sin interpretar ni elegir productos), cantidad y unidad si están. No inventes renglones.
- Si el cliente ya tiene un pedido y agrega cosas, intent = "agregado_pedido".
- Si pregunta por su presupuesto ("¿y el presupuesto?"), intent = "estado_pedido".
- Si responde a un presupuesto ya enviado (acepta, dice que está caro, pide descuento, cambios), intent = "respuesta_presupuesto" o "negociacion".
- Reclamos, enojo → "reclamo" y sentimiento acorde. Pide hablar con una persona → "pedir_humano". Consultas de cómo instalar/conectar → "tecnica_instalacion".
- nombre_detectado solo si el cliente dice su nombre (no uses el nombre de perfil). tipo_detectado solo si lo declara.`;
