import { describe, expect, it } from "vitest";
import { normalizePhone, phoneVariants } from "./phone";
import { computeWindow, formatRemaining } from "./window";

describe("computeWindow (24h con margen de 5 min)", () => {
  const last = new Date("2026-11-22T10:00:00Z");
  const exp = new Date(last.getTime() + 24 * 3_600_000);
  it("abierta a las 23h50", () => expect(computeWindow(exp, new Date(last.getTime() + 23 * 3_600_000 + 50 * 60_000)).open).toBe(true));
  it("cerrada a las 23h56 por el margen", () => expect(computeWindow(exp, new Date(last.getTime() + 23 * 3_600_000 + 56 * 60_000)).open).toBe(false));
  it("cerrada a las 24h01", () => expect(computeWindow(exp, new Date(last.getTime() + 24 * 3_600_000 + 60_000)).open).toBe(false));
  it("sin inbound nunca → cerrada", () => expect(computeWindow(null).open).toBe(false));
  it("formatRemaining", () => {
    expect(formatRemaining(0)).toBe("cerrada");
    expect(formatRemaining(3_660_000)).toBe("1 h 1 min");
  });
});

describe("teléfonos (Argentina)", () => {
  it("normaliza con +", () => expect(normalizePhone("54 9 11 5555-0001")).toBe("+5491155550001"));
  it("variantes con y sin 9", () => expect(phoneVariants("+541155550001").sort()).toEqual(["+541155550001", "+5491155550001"]));
});
