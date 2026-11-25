// Calificación inicial del cliente (BRIEF §4): nombre → tipo (botones) → empresa (opcional).

export type TipoCliente = "consumidor_final" | "empresa" | "electricista";
export type OnboardingStep = "needs_name" | "needs_tipo" | "needs_empresa" | "complete";

export const TIPO_BUTTONS: { id: `tipo:${TipoCliente}`; title: string }[] = [
  { id: "tipo:consumidor_final", title: "Consumidor final" },
  { id: "tipo:empresa", title: "Empresa" },
  { id: "tipo:electricista", title: "Electricista" },
];

export const TIPO_QUESTION = "¿Qué tipo de cliente sos?";

/** Interpreta la respuesta al tipo de cliente: botón (sin LLM) o texto libre. */
export function parseTipoReply(input: { interactiveId?: string | null; text?: string | null }): TipoCliente | null {
  const id = input.interactiveId ?? "";
  if (id.startsWith("tipo:")) {
    const t = id.slice(5);
    if (t === "consumidor_final" || t === "empresa" || t === "electricista") return t;
  }
  const t = (input.text ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/\b(electricista|instalador|matriculad[oa])\b/.test(t)) return "electricista";
  if (/\b(empresa|sociedad|srl|s\.?a\.?|constructora|comercio|negocio|pyme|corralon)\b/.test(t)) return "empresa";
  if (/\b(consumidor|particular|final|para (mi )?casa|personal)\b/.test(t)) return "consumidor_final";
  return null;
}

export function nextStep(c: { nombre: string | null; tipo_cliente: TipoCliente | null; razon_social: string | null; empresa_preguntada?: boolean }): OnboardingStep {
  if (!c.nombre?.trim()) return "needs_name";
  if (!c.tipo_cliente) return "needs_tipo";
  if (c.tipo_cliente === "empresa" && !c.razon_social && !c.empresa_preguntada) return "needs_empresa";
  return "complete";
}

/** Valida CUIT argentino (11 dígitos, dígito verificador módulo 11). */
export function isValidCuit(raw: string): boolean {
  const d = raw.replace(/\D/g, "");
  if (d.length !== 11) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((acc, wi, i) => acc + wi * Number(d[i]), 0);
  let dv = 11 - (sum % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) return false;
  return dv === Number(d[10]);
}

export function formatCuit(raw: string): string {
  const d = raw.replace(/\D/g, "");
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : raw;
}

/** Instrucción para el modelo según el paso de calificación. */
export function qualificationInstruction(step: OnboardingStep): string {
  switch (step) {
    case "needs_name":
      return "El cliente todavía no dio su nombre: saludá y pedile el nombre de forma natural (si ya mandó un pedido, confirmá que lo recibiste y pedí el nombre).";
    case "needs_tipo":
      return "Ya tenemos el nombre. NO preguntes el tipo de cliente con texto: el sistema envía automáticamente los botones (Consumidor final · Empresa · Electricista) después de tu mensaje.";
    case "needs_empresa":
      return "Es empresa: pedí la razón social y, si la tiene a mano, el CUIT (opcional, puede completarlo después).";
    case "complete":
      return "El cliente ya está registrado: no le vuelvas a pedir nombre ni tipo.";
  }
}
