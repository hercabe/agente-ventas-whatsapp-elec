import { describe, expect, it } from "vitest";
import { decideHandoff } from "./handoff";
import { buildContactCard, buildSystemPrompt, FIXED_GUARDRAILS } from "./prompt";
import { formatCuit, isValidCuit, nextStep, parseTipoReply, TIPO_BUTTONS } from "./qualification";
import { botMayReply, transition } from "./state";

describe("state machine", () => {
  it("el bot responde solo con IA encendida y estados de bot", () => {
    expect(botMayReply("ia_activa", true)).toBe(true);
    expect(botMayReply("pedido_en_cotizacion", true)).toBe(true);
    expect(botMayReply("ia_activa", false)).toBe(false);
    expect(botMayReply("humano_activo", true)).toBe(false);
    expect(botMayReply("handoff_pendiente", true)).toBe(false);
    expect(botMayReply("pausada", true)).toBe(false);
  });

  it("transiciones principales", () => {
    expect(transition("cerrada", { type: "inbound_batch" })).toBe("ia_activa");
    expect(transition("ia_activa", { type: "request_registered" })).toBe("pedido_en_cotizacion");
    expect(transition("humano_activo", { type: "request_registered" })).toBe("humano_activo");
    expect(transition("pedido_en_cotizacion", { type: "bot_replied", expectsAnswer: true })).toBe("pedido_en_cotizacion");
    expect(transition("ia_activa", { type: "bot_replied", expectsAnswer: true })).toBe("esperando_cliente");
    expect(transition("esperando_cliente", { type: "customer_replied_to_quote" })).toBe("handoff_pendiente");
    expect(transition("handoff_pendiente", { type: "human_took_over" })).toBe("humano_activo");
    expect(transition("humano_activo", { type: "human_released", hasOpenRequest: true })).toBe("pedido_en_cotizacion");
    expect(transition("humano_activo", { type: "human_released", hasOpenRequest: false })).toBe("ia_activa");
  });
});

describe("calificación inicial", () => {
  it("botones de tipo válidos para WhatsApp (≤ 20 caracteres)", () => {
    expect(TIPO_BUTTONS).toHaveLength(3);
    expect(TIPO_BUTTONS.every((b) => b.title.length <= 20)).toBe(true);
  });

  it("parsea botón sin LLM y texto libre", () => {
    expect(parseTipoReply({ interactiveId: "tipo:electricista" })).toBe("electricista");
    expect(parseTipoReply({ text: "soy electricista matriculado" })).toBe("electricista");
    expect(parseTipoReply({ text: "Es para una constructora" })).toBe("empresa");
    expect(parseTipoReply({ text: "particular, para mi casa" })).toBe("consumidor_final");
    expect(parseTipoReply({ text: "hola" })).toBeNull();
  });

  it("pasos: nombre → tipo → empresa → completo", () => {
    expect(nextStep({ nombre: null, tipo_cliente: null, razon_social: null })).toBe("needs_name");
    expect(nextStep({ nombre: "Juan", tipo_cliente: null, razon_social: null })).toBe("needs_tipo");
    expect(nextStep({ nombre: "Juan", tipo_cliente: "empresa", razon_social: null })).toBe("needs_empresa");
    expect(nextStep({ nombre: "Juan", tipo_cliente: "empresa", razon_social: null, empresa_preguntada: true })).toBe("complete");
    expect(nextStep({ nombre: "Juan", tipo_cliente: "electricista", razon_social: null })).toBe("complete");
  });

  it("CUIT", () => {
    expect(isValidCuit("20-12345678-6")).toBe(true);
    expect(isValidCuit("20-12345678-5")).toBe(false);
    expect(formatCuit("20123456786")).toBe("20-12345678-6");
  });
});

describe("handoff", () => {
  const base = { intents_secundarias: [], sentimiento: "neutral" as const };
  it.each([
    ["pedir_humano", "persona"],
    ["reclamo", "Reclamo"],
    ["negociacion", "Negociación"],
    ["tecnica_instalacion", "técnica"],
  ] as const)("%s → deriva", (intent, reason) => {
    const d = decideHandoff({ ...base, intent }, { quoteSentAndOpen: false });
    expect(d.handoff && d.reason).toMatch(reason);
  });
  it("respuesta a presupuesto enviado → deriva; sin presupuesto enviado no", () => {
    expect(decideHandoff({ ...base, intent: "respuesta_presupuesto" }, { quoteSentAndOpen: true }).handoff).toBe(true);
    expect(decideHandoff({ ...base, intent: "respuesta_presupuesto" }, { quoteSentAndOpen: false }).handoff).toBe(false);
  });
  it("enojo o guardrail repetido → deriva", () => {
    expect(decideHandoff({ ...base, intent: "pedido", sentimiento: "enojado" }, { quoteSentAndOpen: false }).handoff).toBe(true);
    expect(decideHandoff({ ...base, intent: "pedido" }, { quoteSentAndOpen: false, guardrailBlocks: 2 }).handoff).toBe(true);
  });
  it("pedido normal → no deriva", () => {
    expect(decideHandoff({ ...base, intent: "pedido" }, { quoteSentAndOpen: false })).toEqual({ handoff: false });
  });
});

describe("prompt", () => {
  it("incluye guardrails fijos primero y recordatorio final", () => {
    const p = buildSystemPrompt({ global: "Somos Eléctrica Demo", task: null, business: { nombre: "Eléctrica Demo", horarios: "L a V 8-18" }, contactCard: "-", qualification: "-", toolHints: [] });
    expect(p.startsWith(FIXED_GUARDRAILS)).toBe(true);
    expect(p).toContain("Horarios: L a V 8-18");
    expect(p).toContain("Recordatorio final");
  });

  it("la ficha del cliente nunca incluye costos, listas ni montos", () => {
    const card = buildContactCard(
      { nombre: "Juan", tipo_cliente: "electricista", razon_social: null, profile_name: "Juancho", ...({ costo: 1, total: 999, price_list_name: "Lista 7" } as object) },
      { estado: "cotizado", numero: 12, quote_estado: "listo_para_aprobar", ...({ total: 9438, markup: 30 } as object) },
    );
    expect(card).toContain("presupuesto #12");
    expect(card.toLowerCase()).not.toMatch(/costo|lista|markup|9438|999|total/);
  });
});
