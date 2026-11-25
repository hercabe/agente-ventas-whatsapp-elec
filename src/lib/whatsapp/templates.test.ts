import { describe, expect, it } from "vitest";
import { BASE_TEMPLATES, templateVariables, toComponents, validateTemplate, type TemplateDraft } from "./templates";

const ok: TemplateDraft = { name: "presupuesto_listo", language: "es", category: "UTILITY", body: "Hola {{1}}, tu presupuesto #{{2}} está listo.", examples: ["Juan", "12"] };

describe("validateTemplate", () => {
  it("acepta un template válido y los templates base", () => {
    expect(validateTemplate(ok)).toEqual([]);
    for (const t of BASE_TEMPLATES) expect(validateTemplate(t)).toEqual([]);
  });
  it.each<[Partial<TemplateDraft>, RegExp]>([
    [{ name: "Presupuesto Listo" }, /minúsculas/],
    [{ language: "es_AR" }, /"es"/],
    [{ body: "Hola {{1}} y {{3}} listo.", examples: ["a", "b"] }, /consecutivas/],
    [{ body: "{{1}}, tu presupuesto está listo.", examples: ["Juan"] }, /empiezan o terminan/],
    [{ body: "Hola {{1}} {{2}} listo.", examples: ["a", "b"] }, /seguidas/],
    [{ examples: ["Juan"] }, /ejemplo por variable/],
    [{ quickReplies: ["a", "b", "c", "d"] }, /Máximo 3/],
  ])("rechaza %o", (patch, re) => {
    expect(validateTemplate({ ...ok, ...patch }).join(" ")).toMatch(re);
  });
});

describe("componentes", () => {
  it("variables y componentes con ejemplos y botones", () => {
    expect(templateVariables(ok.body)).toEqual([1, 2]);
    expect(toComponents({ ...ok, quickReplies: ["Ver presupuesto"] })).toEqual([
      { type: "BODY", text: ok.body, example: { body_text: [["Juan", "12"]] } },
      { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Ver presupuesto" }] },
    ]);
  });
});
