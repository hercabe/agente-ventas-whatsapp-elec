// Templates de WhatsApp: validación estricta (BRIEF §15) y formato de componentes (Meta/YCloud).

export type TemplateDraft = {
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  body: string;
  examples: string[];
  quickReplies?: string[];
  footer?: string;
};

export type TemplateComponent =
  | { type: "BODY"; text: string; example?: { body_text: string[][] } }
  | { type: "FOOTER"; text: string }
  | { type: "BUTTONS"; buttons: { type: "QUICK_REPLY"; text: string }[] };

export function templateVariables(body: string): number[] {
  return [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
}

export function validateTemplate(t: TemplateDraft): string[] {
  const errors: string[] = [];
  if (!/^[a-z0-9_]{1,512}$/.test(t.name)) errors.push("Nombre: solo minúsculas, números y guion bajo (ej. presupuesto_listo).");
  if (t.language !== "es") errors.push('Idioma: usar "es" (YCloud/Meta no acepta "es_AR" para nuestros templates).');
  const body = t.body.trim();
  if (!body) errors.push("El cuerpo está vacío.");
  if (body.length > 1024) errors.push("El cuerpo supera 1024 caracteres.");
  const vars = templateVariables(body);
  const unique = [...new Set(vars)].sort((a, b) => a - b);
  if (unique.some((v, i) => v !== i + 1)) errors.push("Las variables deben ser consecutivas desde {{1}}.");
  if (/^\s*\{\{\d+\}\}/.test(body) || /\{\{\d+\}\}\s*$/.test(body)) errors.push("Meta rechaza templates que empiezan o terminan con una variable.");
  if (/\{\{\d+\}\}\s*\{\{\d+\}\}/.test(body)) errors.push("No puede haber dos variables seguidas.");
  if (t.examples.length !== unique.length || t.examples.some((e) => !e.trim())) errors.push(`Completá un ejemplo por variable (${unique.length}).`);
  if (/\n{3,}/.test(body)) errors.push("Demasiados saltos de línea seguidos.");
  if ((t.quickReplies ?? []).length > 3) errors.push("Máximo 3 botones de respuesta rápida.");
  if ((t.quickReplies ?? []).some((q) => !q.trim() || q.length > 25)) errors.push("Botones: texto de 1 a 25 caracteres.");
  if (t.footer && t.footer.length > 60) errors.push("El pie supera 60 caracteres.");
  return errors;
}

export function toComponents(t: TemplateDraft): TemplateComponent[] {
  const components: TemplateComponent[] = [
    { type: "BODY", text: t.body.trim(), ...(t.examples.length ? { example: { body_text: [t.examples] } } : {}) },
  ];
  if (t.footer?.trim()) components.push({ type: "FOOTER", text: t.footer.trim() });
  if (t.quickReplies?.length) components.push({ type: "BUTTONS", buttons: t.quickReplies.map((text) => ({ type: "QUICK_REPLY", text })) });
  return components;
}

/** Templates base que necesita el flujo (BRIEF §9 y §15). */
export const BASE_TEMPLATES: (TemplateDraft & { purpose: string })[] = [
  {
    purpose: "presupuesto_listo",
    name: "presupuesto_listo",
    language: "es",
    category: "UTILITY",
    body: "Hola {{1}}, tu presupuesto #{{2}} ya está listo. Tocá el botón para recibirlo por este chat.",
    examples: ["Juan", "125"],
    quickReplies: ["Ver presupuesto"],
  },
  {
    purpose: "retomar_conversacion",
    name: "retomar_conversacion",
    language: "es",
    category: "UTILITY",
    body: "Hola {{1}}, te escribimos por tu consulta. ¿Podemos seguir por acá?",
    examples: ["Juan"],
    quickReplies: ["Sí, sigamos"],
  },
  {
    purpose: "aclaracion_pedido",
    name: "aclaracion_pedido",
    language: "es",
    category: "UTILITY",
    body: "Hola {{1}}, para preparar tu presupuesto necesitamos una aclaración: {{2}} ¡Gracias!",
    examples: ["Juan", "¿El caño es corrugado o rígido?"],
  },
];
