// =============================================================================
// Guardrail de salida del bot (BRIEF §13): ninguna IA envía precios, montos,
// costos, listas ni confirma stock. Se aplica a TODO texto generado por IA antes
// de enviarlo al cliente (bot y aclaraciones pedidas desde la mesa).
// Módulo PURO compartido con el MCP cotizador.
//
// Diseño: preferimos falsos positivos (se regenera o se deriva a humano) antes
// que dejar pasar un precio. Las medidas del rubro ("3 térmicas de 20", "cable
// 2,5", "2x20", "40A 30mA") deben pasar: no llevan moneda ni separador de miles.
// =============================================================================

export type GuardrailRule =
  | "moneda"
  | "monto_miles"
  | "monto_abreviado"
  | "precio_con_numero"
  | "porcentaje"
  | "iva_con_numero"
  | "dato_interno"
  | "confirma_stock";

export type GuardrailViolation = { rule: GuardrailRule; match: string };

export type GuardrailResult = { ok: boolean; violations: GuardrailViolation[] };

const RULES: { rule: GuardrailRule; re: RegExp }[] = [
  // Símbolos y nombres de moneda.
  { rule: "moneda", re: /(\$|US\$|u\$s|\bUSD\b|\bARS\b|\bpesos?\b|\bd[oó]lares?\b|\bmangos?\b)/i },
  // Números con separador de miles: 1.500 · 12,000 · 1.234,56
  { rule: "monto_miles", re: /\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?\b/ },
  // 15k · 20 mil · 3 lucas · 2 palos
  { rule: "monto_abreviado", re: /\b\d+(?:[.,]\d+)?\s*(?:k\b|mil\b|lucas?\b|palos?\b|millones?\b)/i },
  // "precio ... 1500", "sale 300", "total: 45", "cuesta 12"
  {
    rule: "precio_con_numero",
    re: /\b(precios?|cuesta|cuestan|sale|salen|vale|valen|total|importe|monto|abon(?:a|ar|ás)|pag(?:a|ar|ás))\b[^.\n?!]{0,25}\d/i,
  },
  // Descuentos / recargos / IVA en porcentaje.
  { rule: "porcentaje", re: /\d+(?:[.,]\d+)?\s*%/ },
  { rule: "iva_con_numero", re: /\bIVA\b[^.\n]{0,15}\d/i },
  // Información interna del negocio.
  {
    rule: "dato_interno",
    re: /\b(lista\s*(?:de\s*precios?\s*)?\d|markup|mark-up|costos?\b|margen(?:es)?\b|rentabilidad)/i,
  },
  // Confirmar stock (el bot no ve stock; lo confirma el humano en el presupuesto).
  {
    rule: "confirma_stock",
    re: /\b(hay|tenemos|queda[n]?|contamos con)\s+(?:\w+\s+){0,2}(stock|en existencia|disponibles?)\b|\ben stock\b/i,
  },
];

export function checkBotOutput(text: string): GuardrailResult {
  const violations: GuardrailViolation[] = [];
  for (const { rule, re } of RULES) {
    const m = text.match(re);
    if (m) violations.push({ rule, match: m[0] });
  }
  return { ok: violations.length === 0, violations };
}

/** Texto seguro de reemplazo cuando el bot insiste en una respuesta bloqueada. */
export const SAFE_FALLBACK_MESSAGE =
  "Gracias por tu mensaje. Lo estamos revisando y en breve te responde alguien del equipo.";
