import { describe, expect, it } from "vitest";
import { priceDraft } from "./draft.ts";

const catalog = {
  productos: [
    { id: "p1", codigo: "C25", descripcion: "Cable 2,5 celeste", marca: null, categoria: null, unidad: "metro", multiplo: 1, activo: true },
    { id: "p2", codigo: "TM20", descripcion: "Termomagnética 2x20", marca: null, categoria: null, unidad: "unidad", multiplo: 1, activo: true },
    { id: "p3", codigo: "TM20B", descripcion: "Termomagnética 2x20 B", marca: null, categoria: null, unidad: "unidad", multiplo: 1, activo: false },
  ],
  costos: [
    { codigo: "C25", costo: 100, actualizadoAt: "" },
    { codigo: "TM20", costo: 5000, actualizadoAt: "" },
    { codigo: "TM20B", costo: 4000, actualizadoAt: "" },
  ],
  stock: [
    { codigo: "C25", disponible: 300, actualizadoAt: null },
    { codigo: "TM20", disponible: 0, actualizadoAt: null },
  ],
};
const ctx = { markupPct: 30, listaNombre: "Lista 7", avisoSinMargen: false, ivaModo: "mas_iva" as const, ivaPct: 21 };

describe("priceDraft", () => {
  it("calcula con pricing.ts, excluye alternativas del total y arma el payload de la RPC", () => {
    const r = priceDraft(
      [
        { codigo: "C25", cantidad: 10, renglon_cliente: "10 m cable 2,5 celeste", confianza: "alta", origen: "equivalencia" },
        { codigo: "TM20", cantidad: 1, renglon_cliente: "térmica 2x20", propuesto_codigo: "TM20B" },
        { codigo: "TM20B", cantidad: 1, renglon_cliente: "térmica 2x20", es_alternativa: true },
      ],
      catalog,
      ctx,
    );
    expect(r.neto).toBe(7800);
    expect(r.total).toBe(9438);
    expect(r.lineas[2]).toMatchObject({ es_alternativa: true, precio_unitario: 5200 });
    expect(r.rpcItems[0]).toMatchObject({ product_id: "p1", propuesto_product_id: "p1", texto_normalizado: "cable 2.5 celeste" });
    expect(r.rpcItems[1]).toMatchObject({ product_id: "p2", propuesto_product_id: "p3" });
    expect(r.advertencias.some((a) => a.includes("Sin stock suficiente: TM20"))).toBe(true);
    expect(r.advertencias.some((a) => a.includes("inactivo: TM20B"))).toBe(true);
  });

  it("avisa lista sin margen y líneas bajo costo", () => {
    const r = priceDraft([{ codigo: "C25", cantidad: 1, precio_unitario_manual: 90 }], catalog, { ...ctx, markupPct: 0, avisoSinMargen: true, listaNombre: "Lista 8" });
    expect(r.advertencias[0]).toMatch(/SIN MARGEN/);
    expect(r.advertencias.some((a) => a.includes("debajo del costo"))).toBe(true);
  });

  it("rechaza códigos inexistentes y productos sin costo", () => {
    expect(() => priceDraft([{ codigo: "NOPE", cantidad: 1 }], catalog, ctx)).toThrow(/inexistentes/);
    const sinCosto = { ...catalog, costos: [] };
    expect(() => priceDraft([{ codigo: "C25", cantidad: 1 }], sinCosto, ctx)).toThrow(/sin costo/);
  });
});
