import { describe, expect, it } from "vitest";
import { checkBotOutput } from "./guardrails";

describe("checkBotOutput — bloquea precios y datos internos", () => {
  it.each([
    ["El cable sale $1500 el metro", "moneda"],
    ["Te queda en 1.500 el rollo", "monto_miles"],
    ["Son unos 12,000 en total", "monto_miles"],
    ["Te lo dejo en 15k", "monto_abreviado"],
    ["Serían 20 mil aprox", "monto_abreviado"],
    ["El precio es 350", "precio_con_numero"],
    ["Total: 4500", "precio_con_numero"],
    ["Cuesta 120 cada una", "precio_con_numero"],
    ["Te hago un 10% de descuento", "porcentaje"],
    ["Más IVA 21", "iva_con_numero"],
    ["Te pongo la lista 3", "dato_interno"],
    ["El costo de la térmica subió", "dato_interno"],
    ["Con ese margen no llegamos", "dato_interno"],
    ["Sí, hay stock de esa térmica", "confirma_stock"],
    ["Tenemos disponibles 30 cajas", "confirma_stock"],
    ["Son 300 pesos", "moneda"],
    ["Sale 20 dólares", "moneda"],
  ])("%s → %s", (text, rule) => {
    const r = checkBotOutput(text);
    expect(r.ok).toBe(false);
    expect(r.violations.map((v) => v.rule)).toContain(rule);
  });
});

describe("checkBotOutput — deja pasar medidas y mensajes normales del rubro", () => {
  it.each([
    "Perfecto, anoté 3 térmicas de 20 y 10 metros de cable 2,5 celeste.",
    "¿La térmica 2x20 la querés curva C?",
    "Un disyuntor 40A 30mA, ¿bipolar o tetrapolar?",
    "Caño corrugado de 3/4, ¿cuántos metros?",
    "Recibimos tu pedido, te enviamos el presupuesto en breve.",
    "Estamos preparando tu presupuesto #12, apenas esté listo te lo mandamos.",
    "Atendemos de lunes a viernes de 8 a 18 y sábados de 9 a 13.",
    "¿Sos consumidor final, empresa o electricista?",
    "Hacemos envíos en zona norte; también podés retirar por el local.",
    "Cable de 2.5 mm² por 100 metros, anotado.",
  ])("%s", (text) => {
    const r = checkBotOutput(text);
    expect(r.violations).toEqual([]);
  });
});
