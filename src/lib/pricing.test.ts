import { describe, expect, it } from "vitest";
import { calcularPresupuesto, markupToMargenPct } from "./pricing";

const base = { ivaModo: "mas_iva" as const, ivaPct: 21 };

describe("calcularPresupuesto", () => {
  it.each([
    [40, 140],
    [50, 150],
    [60, 160],
    [70, 170],
    [15, 115],
    [20, 120],
    [30, 130],
    [0, 100],
  ])("markup %i%% sobre costo 100 → %i (BRIEF §7)", (markupPct, esperado) => {
    const r = calcularPresupuesto({ ...base, markupPct, items: [{ costo: 100, cantidad: 1 }] });
    expect(r.lineas[0].precioUnitario).toBe(esperado);
    expect(r.neto).toBe(esperado);
  });

  it("+ IVA: precios netos y el IVA se suma al total", () => {
    const r = calcularPresupuesto({ ...base, markupPct: 30, items: [{ costo: 100, cantidad: 2 }] });
    expect(r.lineas[0]).toMatchObject({ precioUnitario: 130, subtotal: 260 });
    expect(r).toMatchObject({ neto: 260, iva: 54.6, total: 314.6 });
  });

  it("IVA incluido: precios finales y el IVA se desagrega", () => {
    const r = calcularPresupuesto({ markupPct: 30, ivaModo: "iva_incluido", ivaPct: 21, items: [{ costo: 100, cantidad: 2 }] });
    expect(r.lineas[0]).toMatchObject({ precioUnitario: 157.3, subtotal: 314.6, precioUnitarioNeto: 130 });
    expect(r).toMatchObject({ total: 314.6, neto: 260, iva: 54.6 });
  });

  it("markup 30 % equivale a margen ≈ 23,08 % (BRIEF notas)", () => {
    const r = calcularPresupuesto({ ...base, markupPct: 30, items: [{ costo: 100, cantidad: 1 }] });
    expect(r.margenPct).toBe(23.08);
    expect(markupToMargenPct(30)).toBe(23.08);
  });

  it("lista 8 (0 %) marca sinMargen", () => {
    const r = calcularPresupuesto({ ...base, markupPct: 0, items: [{ costo: 100, cantidad: 1 }] });
    expect(r.sinMargen).toBe(true);
    expect(r.margenPct).toBe(0);
  });

  it("cantidades decimales (metros) y costos con decimales", () => {
    const r = calcularPresupuesto({ ...base, markupPct: 40, items: [{ costo: 123.4567, cantidad: 12.5 }] });
    // 123.46 × 1.4 = 172.844 → 172.84 ; × 12.5 = 2160.5
    expect(r.lineas[0].precioUnitario).toBe(172.84);
    expect(r.lineas[0].subtotal).toBe(2160.5);
  });

  it("redondeo unitario a la decena, al más cercano y hacia arriba", () => {
    const items = [{ costo: 101, cantidad: 3 }]; // ×1.4 = 141.4
    const cercano = calcularPresupuesto({ ...base, markupPct: 40, items, redondeo: { modo: "decena", aplicar: "unitario" } });
    expect(cercano.lineas[0].precioUnitario).toBe(140);
    expect(cercano.neto).toBe(420);
    const arriba = calcularPresupuesto({ ...base, markupPct: 40, items, redondeo: { modo: "decena", aplicar: "unitario", direccion: "arriba" } });
    expect(arriba.lineas[0].precioUnitario).toBe(150);
  });

  it("redondeo del total a la centena", () => {
    const r = calcularPresupuesto({ ...base, markupPct: 30, items: [{ costo: 100, cantidad: 2 }], redondeo: { modo: "centena", aplicar: "total" } });
    expect(r.total).toBe(300); // 314.6 → 300
    expect(r.iva).toBe(40);
  });

  it("precio manual por línea y aviso de línea bajo costo", () => {
    const r = calcularPresupuesto({
      ...base,
      markupPct: 40,
      items: [
        { costo: 100, cantidad: 1 },
        { costo: 100, cantidad: 1, precioUnitarioManual: 90 },
      ],
    });
    expect(r.lineas[1]).toMatchObject({ precioUnitario: 90, manual: true, bajoCosto: true });
    expect(r.lineasBajoCosto).toBe(1);
    expect(r.neto).toBe(230);
  });

  it("varias líneas suman bien sin errores de punto flotante", () => {
    const items = Array.from({ length: 10 }, () => ({ costo: 0.1, cantidad: 3 }));
    const r = calcularPresupuesto({ ...base, markupPct: 0, items });
    expect(r.neto).toBe(3);
    expect(r.costoTotal).toBe(3);
  });

  it("rechaza entradas inválidas", () => {
    expect(() => calcularPresupuesto({ ...base, markupPct: -1, items: [] })).toThrow();
    expect(() => calcularPresupuesto({ ...base, markupPct: 10, items: [{ costo: 10, cantidad: 0 }] })).toThrow(/Cantidad/);
    expect(() => calcularPresupuesto({ ...base, markupPct: 10, items: [{ costo: -1, cantidad: 1 }] })).toThrow(/Costo/);
  });
});
