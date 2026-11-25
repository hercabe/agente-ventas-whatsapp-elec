import { describe, expect, it } from "vitest";
import { normalizeCustomerText, normalizeSearchText } from "./normalize";

describe("normalizeSearchText", () => {
  it("minúsculas, sin acentos, coma decimal y espacios", () => {
    expect(normalizeSearchText("  Cable  2,5 mm  CELESTE  ")).toBe("cable 2.5 mm celeste");
    expect(normalizeSearchText("Térmica Bipolar")).toBe("termica bipolar");
  });
});

describe("normalizeCustomerText (clave de equivalencias)", () => {
  it("variantes del mismo pedido producen la misma clave", () => {
    const a = normalizeCustomerText("10 m cable 2,5 celeste");
    const b = normalizeCustomerText("cable 2.5 celeste");
    const c = normalizeCustomerText("Cable 2,5 Celeste!!");
    expect(a).toBe("cable 2.5 celeste");
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  it("conserva medidas del rubro como 2x20", () => {
    expect(normalizeCustomerText("3 térmicas 2x20")).toBe("termicas 2x20");
  });
});
