import { describe, expect, it } from "vitest";
import { precioDisplayANeto } from "../../pricing";
import { cantidadAdicional, sugerirKits, type KitDef } from "./kits";
import { adicionalId, applyOps, lineasCotizables, pendientes } from "./ops";
import { etiquetas, rankOpciones, recomendar } from "./rank";
import type { Opcion, Propuesta, Renglon } from "./types";
import { lineaRenglon, precioUnitario, resumen } from "./view";

const opt = (codigo: string, o: Partial<Opcion> = {}): Opcion => ({
  product_id: `id-${codigo}`,
  codigo,
  descripcion: `Producto ${codigo}`,
  marca: null,
  unidad: "unidad",
  stock: 10,
  costo: 100,
  costo_desactualizado: false,
  activo: true,
  origen: "busqueda",
  aprendido: 0,
  nota: null,
  ...o,
});

const renglon = (id: string, opciones: Opcion[], o: Partial<Renglon> = {}): Renglon => ({
  id,
  texto_cliente: `pedido ${id}`,
  cantidad: 2,
  unidad: null,
  interpretacion: null,
  opciones,
  elegido: opciones[0]?.codigo ?? null,
  recomendado: opciones[0]?.codigo ?? null,
  descartados: [],
  confianza: "media",
  dudas: null,
  quitado: false,
  ...o,
});

const prop = (renglones: Renglon[]): Propuesta => ({ version: 1, renglones, generado_at: "2026-12-06T00:00:00Z", modelo: "test" });

describe("rankOpciones / recomendar", () => {
  it("prioriza stock suficiente, luego lo aprendido y luego la más barata", () => {
    const sinStock = opt("A", { stock: 0, costo: 900 });
    const parcial = opt("B", { stock: 1, costo: 800 });
    const barata = opt("C", { stock: 50, costo: 100 });
    const cara = opt("D", { stock: 50, costo: 300 });
    const aprendida = opt("E", { stock: 50, costo: 50, aprendido: 3 });
    expect(rankOpciones([sinStock, parcial, barata, cara], 2).map((o) => o.codigo)).toEqual(["C", "D", "B", "A"]);
    expect(rankOpciones([barata, cara, aprendida], 2)[0].codigo).toBe("E");
  });

  it("nunca recomienda algo sin costo o inactivo", () => {
    expect(recomendar([opt("A", { costo: null }), opt("B", { activo: false }), opt("C", { stock: 0 })], 1)).toBe("C");
    expect(recomendar([opt("A", { costo: null })], 1)).toBeNull();
  });

  it("etiquetas: más barato, stock, aprendido (sin etiqueta de margen)", () => {
    const a = opt("A", { costo: 300 });
    const b = opt("B", { costo: 100, aprendido: 2 });
    const c = opt("C", { stock: 1 });
    expect(etiquetas(a, 2, [a, b, c])).not.toContain("más margen");
    expect(etiquetas(b, 2, [a, b, c])).toEqual(expect.arrayContaining(["más barato", "elegido 2×"]));
    expect(etiquetas(c, 2, [a, b, c])).toContain("stock parcial");
  });
});

describe("applyOps", () => {
  const base = () => prop([renglon("r1", [opt("A"), opt("B", { marca: "Sica" }), opt("N", { costo: null })]), renglon("r2", [opt("X")])]);

  it("elige, cambia cantidad, quita y restaura sin mutar el original", () => {
    const p = base();
    const r = applyOps(p, [
      { op: "elegir", renglon: "r1", codigo: "B" },
      { op: "cantidad", renglon: "r1", cantidad: 5 },
      { op: "quitar", renglon: "r2" },
    ]);
    expect(r.errores).toEqual([]);
    expect(r.propuesta.renglones[0]).toMatchObject({ elegido: "B", cantidad: 5 });
    expect(r.propuesta.renglones[1].quitado).toBe(true);
    expect(r.cambios[0]).toContain("Sica");
    expect(p.renglones[0].elegido).toBe("A");
    expect(applyOps(r.propuesta, [{ op: "restaurar", renglon: "r2" }]).propuesta.renglones[1].quitado).toBe(false);
  });

  it("rechaza elegir un código ajeno o sin costo, y cantidades inválidas", () => {
    const r = applyOps(base(), [
      { op: "elegir", renglon: "r1", codigo: "ZZ" },
      { op: "elegir", renglon: "r1", codigo: "N" },
      { op: "cantidad", renglon: "r1", cantidad: 0 },
      { op: "quitar", renglon: "nope" },
    ]);
    expect(r.errores).toHaveLength(4);
    expect(r.propuesta.renglones[0].elegido).toBe("A");
  });

  it("descartar la opción elegida la recuerda y re-elige la siguiente recomendada", () => {
    const r = applyOps(base(), [{ op: "descartar_opcion", renglon: "r1", codigo: "A" }]);
    const r1 = r.propuesta.renglones[0];
    expect(r1.descartados).toEqual(["id-A"]);
    expect(r1.opciones.map((o) => o.codigo)).toEqual(["B", "N"]);
    expect(r1.elegido).toBe("B");
  });

  it("agregar opción (y elegirla) y agregar renglón", () => {
    const r = applyOps(base(), [
      { op: "agregar_opcion", renglon: "r2", opcion: opt("Y"), elegir: true },
      { op: "agregar_renglon", renglon: renglon("r3", [opt("Z")]) },
      { op: "duda", renglon: "r3", texto: "¿qué color?" },
    ]);
    expect(r.propuesta.renglones[1].elegido).toBe("Y");
    expect(r.propuesta.renglones[2]).toMatchObject({ id: "r3", dudas: "¿qué color?" });
  });

  it("pendientes y líneas cotizables", () => {
    const p = prop([renglon("r1", [opt("A")]), renglon("r2", [], { elegido: null }), renglon("r3", [opt("C")], { quitado: true })]);
    expect(lineasCotizables(p).map((r) => r.id)).toEqual(["r1"]);
    expect(pendientes(p)).toEqual(['#2 "pedido r2" no tiene producto elegido']);
  });
});

describe("precios de la vista (siempre con calcularPresupuesto)", () => {
  const ctx = { markupPct: 30, ivaModo: "mas_iva" as const, ivaPct: 21 };
  it("precio unitario por opción", () => {
    expect(precioUnitario(100, ctx)).toBe(130);
    expect(precioUnitario(null, ctx)).toBeNull();
  });
  it("resumen solo de las líneas elegidas, con ganancia en $", () => {
    const p = prop([renglon("r1", [opt("A", { costo: 100 }), opt("B", { costo: 200 })], { elegido: "B", cantidad: 2 }), renglon("r2", [opt("C", { stock: 0 })], { quitado: true })]);
    const r = resumen(p, ctx)!;
    expect(r).toMatchObject({ neto: 520, iva: 109.2, total: 629.2, costoTotal: 400, ganancia: 120, lineas: 1, sinStock: 0 });
  });
});

describe("precio fijado a mano", () => {
  const ctx = { markupPct: 30, ivaModo: "mas_iva" as const, ivaPct: 21 };
  it("pisa la lista solo en ese renglón y se puede volver a la lista", () => {
    const p = prop([renglon("r1", [opt("A", { costo: 100 })]), renglon("r2", [opt("B", { costo: 100 })])]);
    const r = applyOps(p, [{ op: "precio", renglon: "r1", precio: 200 }]);
    expect(r.errores).toEqual([]);
    expect(lineaRenglon(r.propuesta.renglones[0], ctx)).toMatchObject({ precioUnitario: 200, subtotal: 400, manual: true });
    expect(lineaRenglon(r.propuesta.renglones[1], ctx)).toMatchObject({ precioUnitario: 130, manual: false });
    expect(resumen(r.propuesta, ctx)).toMatchObject({ neto: 660, manuales: 1, bajoCosto: 0 });
    const back = applyOps(r.propuesta, [{ op: "precio", renglon: "r1", precio: null }]);
    expect(back.propuesta.renglones[0].precio_manual).toBeNull();
    expect(applyOps(p, [{ op: "precio", renglon: "r1", precio: -1 }]).errores).toHaveLength(1);
  });

  it("se guarda neto: con IVA incluido se muestra con IVA y avisa si queda bajo costo", () => {
    const p = applyOps(prop([renglon("r1", [opt("A", { costo: 100 })], { cantidad: 1 })]), [{ op: "precio", renglon: "r1", precio: precioDisplayANeto(1210, "iva_incluido", 21) }]).propuesta;
    expect(lineaRenglon(p.renglones[0], { ...ctx, ivaModo: "iva_incluido" })).toMatchObject({ precioUnitario: 1210 });
    expect(lineaRenglon(p.renglones[0], ctx)).toMatchObject({ precioUnitario: 1000 });
    const bajo = applyOps(p, [{ op: "precio", renglon: "r1", precio: 50 }]).propuesta;
    expect(resumen(bajo, ctx)).toMatchObject({ bajoCosto: 1 });
  });
});

describe("kits / combos", () => {
  const kits: KitDef[] = [
    { id: "k1", nombre: "Lámpara", disparador_texto: "lampara", disparador_product_id: null, items: [{ product_id: "id-PORT", codigo: "PORT", cantidad: 1, nota: null }] },
    { id: "k2", nombre: "Bastidor", disparador_texto: null, disparador_product_id: "id-BAST", items: [{ product_id: "id-TAPA", codigo: "TAPA", cantidad: 2, nota: "tapa" }] },
  ];
  const catalogo = new Map([opt("PORT"), opt("TAPA")].map((o) => [o.codigo, o]));

  it("sugiere por palabras clave (normalizadas) y por producto entre las opciones", () => {
    const p = prop([renglon("r1", [opt("LAMP")], { texto_cliente: "Lámparas LED 9W" }), renglon("r2", [opt("BAST")]), renglon("r3", [opt("X")])]);
    const s = sugerirKits(p, kits, catalogo);
    expect(s.renglones[0].kits?.map((k) => k.opcion.codigo)).toEqual(["PORT"]);
    expect(s.renglones[1].kits?.[0]).toMatchObject({ kit_id: "k2", cantidad_por_unidad: 2, nota: "tapa" });
    expect(s.renglones[2].kits).toEqual([]);
  });

  it("no sugiere lo que el cliente ya pidió en otro renglón", () => {
    const p = prop([renglon("r1", [opt("LAMP")], { texto_cliente: "lampara" }), renglon("r2", [opt("PORT")])]);
    expect(sugerirKits(p, kits, catalogo).renglones[0].kits).toEqual([]);
  });

  it("agregar_adicional lo pone debajo del base, sin duplicar, y quitar_adicional lo elimina", () => {
    const p = prop([renglon("r1", [opt("LAMP")]), renglon("r2", [opt("X")])]);
    const r = applyOps(p, [
      { op: "agregar_adicional", base: "r1", opcion: opt("PORT"), cantidad: cantidadAdicional(3, 1), kit_id: "k1" },
      { op: "agregar_adicional", base: "r1", opcion: opt("PORT"), cantidad: 1, kit_id: "k1" },
    ]);
    expect(r.errores).toHaveLength(1);
    expect(r.propuesta.renglones.map((x) => x.id)).toEqual(["r1", adicionalId("r1", "PORT"), "r2"]);
    expect(r.propuesta.renglones[1]).toMatchObject({ adicional_de: "r1", kit_id: "k1", cantidad: 3, elegido: "PORT" });
    const q = applyOps(r.propuesta, [{ op: "quitar_adicional", renglon: adicionalId("r1", "PORT") }, { op: "quitar_adicional", renglon: "r2" }]);
    expect(q.propuesta.renglones.map((x) => x.id)).toEqual(["r1", "r2"]);
    expect(q.errores).toHaveLength(1);
  });

  it("cantidad del adicional: proporcional y redondeada hacia arriba", () => {
    expect(cantidadAdicional(3, 2)).toBe(6);
    expect(cantidadAdicional(3, 0.5)).toBe(2);
    expect(cantidadAdicional(1, 0.1)).toBe(1);
  });
});
