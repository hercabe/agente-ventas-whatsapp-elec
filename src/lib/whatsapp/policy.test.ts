import { describe, expect, it } from "vitest";
import { decideSend, toYCloudBody } from "./policy";

const open = { open: true, expiresAt: new Date(), remainingMs: 1000 };
const closed = { open: false, expiresAt: new Date(), remainingMs: 0 };
const text = (body: string) => ({ type: "text" as const, body });

describe("decideSend", () => {
  it("bot con ventana abierta y texto limpio → send", () =>
    expect(decideSend({ origin: "bot", content: text("Recibimos tu pedido"), window: open })).toEqual({ action: "send", override: false }));

  it("bot con precio → bloqueado por guardrail aunque la ventana esté abierta", () =>
    expect(decideSend({ origin: "bot", content: text("Sale $1500"), window: open })).toMatchObject({ action: "block", reason: "guardrail" }));

  it("aclaración pasa por guardrail", () =>
    expect(decideSend({ origin: "clarification", content: text("Te queda en 1.500"), window: open })).toMatchObject({ reason: "guardrail" }));

  it("contenido libre con ventana cerrada → bloqueado (bot, quote, system)", () => {
    for (const origin of ["bot", "system", "clarification"] as const)
      expect(decideSend({ origin, content: text("hola"), window: closed })).toMatchObject({ action: "block", reason: "window_closed" });
    expect(decideSend({ origin: "quote", content: text("Presupuesto"), window: closed, hasApprovedSnapshot: true })).toMatchObject({ reason: "window_closed" });
  });

  it("template siempre permitido con ventana cerrada", () =>
    expect(decideSend({ origin: "quote", content: { type: "template", name: "presupuesto_listo", language: "es", bodyParams: ["Juan", "12"] }, window: closed, hasApprovedSnapshot: true }).action).toBe("send"));

  it("humano fuera de ventana: bloqueado salvo override de admin con motivo", () => {
    expect(decideSend({ origin: "human", content: text("hola"), window: closed })).toMatchObject({ reason: "window_closed" });
    expect(decideSend({ origin: "human", content: text("hola"), window: closed, override: { byAdmin: false, reason: "urgente cliente" } })).toMatchObject({ reason: "window_closed" });
    expect(decideSend({ origin: "human", content: text("hola"), window: closed, override: { byAdmin: true, reason: "x" } })).toMatchObject({ reason: "window_closed" });
    expect(decideSend({ origin: "human", content: text("hola"), window: closed, override: { byAdmin: true, reason: "cliente llamó por teléfono" } })).toEqual({ action: "send", override: true });
  });

  it("el humano puede escribir precios (no pasa por guardrail)", () =>
    expect(decideSend({ origin: "human", content: text("Te lo dejo en $1500"), window: open }).action).toBe("send"));

  it("presupuesto sin snapshot aprobado → bloqueado", () =>
    expect(decideSend({ origin: "quote", content: text("x"), window: open })).toMatchObject({ reason: "missing_snapshot" }));

  it("valida botones (máx 3, título ≤ 20)", () => {
    const b = (n: number, title = "Ok") => ({ type: "buttons" as const, body: "¿Tipo?", buttons: Array.from({ length: n }, (_, i) => ({ id: `b${i}`, title })) });
    expect(decideSend({ origin: "bot", content: b(4), window: open })).toMatchObject({ reason: "invalid_content" });
    expect(decideSend({ origin: "bot", content: b(1, "Un título demasiado largo"), window: open })).toMatchObject({ reason: "invalid_content" });
  });
});

describe("toYCloudBody", () => {
  it("botones interactivos", () => {
    expect(toYCloudBody({ type: "buttons", body: "¿Qué tipo de cliente sos?", buttons: [{ id: "tipo:empresa", title: "Empresa" }] })).toEqual({
      type: "interactive",
      interactive: { type: "button", body: { text: "¿Qué tipo de cliente sos?" }, action: { buttons: [{ type: "reply", reply: { id: "tipo:empresa", title: "Empresa" } }] } },
    });
  });
  it("template con parámetros de body e idioma es", () => {
    expect(toYCloudBody({ type: "template", name: "presupuesto_listo", language: "es", bodyParams: ["Juan", "12"] })).toEqual({
      type: "template",
      template: { name: "presupuesto_listo", language: { code: "es" }, components: [{ type: "body", parameters: [{ type: "text", text: "Juan" }, { type: "text", text: "12" }] }] },
    });
  });
});
