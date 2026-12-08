import { describe, expect, it } from "vitest";
import { parseBrandPrefixes } from "./brands";

describe("parseBrandPrefixes", () => {
  it("lee PREFIJO=Marca o PREFIJO: Marca, ignora vacías y normaliza a mayúsculas", () => {
    expect(parseBrandPrefixes("jel=Jeluz\n\nSIC: Sica \r\nABB = ABB")).toEqual({ map: { JEL: "Jeluz", SIC: "Sica", ABB: "ABB" }, errores: [] });
  });
  it("reporta líneas mal formadas", () => {
    expect(parseBrandPrefixes("JEL Jeluz").errores).toHaveLength(1);
  });
});
