import { describe, expect, it } from "vitest";
import { mapCatalogCsv, parseCsv, parseNumber } from "./csv";

describe("parseNumber", () => {
  it.each([
    ["1.234,56", 1234.56],
    ["1234.56", 1234.56],
    ["$ 1.234", 1234],
    ["1,5", 1.5],
    ["1,234.5", 1234.5],
    ["", undefined],
    ["abc", undefined],
  ])("%s → %s", (raw, n) => expect(parseNumber(raw)).toBe(n));
});

describe("parseCsv", () => {
  it("separador ; con comillas y comas internas", () => {
    expect(parseCsv('a;b\n"x; y";"dice ""hola"""\n')).toEqual([["a", "b"], ["x; y", 'dice "hola"']]);
  });
});

describe("mapCatalogCsv", () => {
  it("mapea alias de columnas exportadas del ERP", () => {
    const csv = "Código;Descripción;Rubro;Existencia;Precio Costo;Activo\n123;Cable 2,5 celeste;Cables;300;1.234,50;SI\n456;Caja;Cajas;0;80;no\n;sin codigo;;;;\n";
    const r = mapCatalogCsv(csv);
    expect(r.rows).toEqual([
      { codigo: "123", descripcion: "Cable 2,5 celeste", categoria: "Cables", stock: 300, costo: 1234.5, activo: true, marca: undefined, unidad: undefined, multiplo: undefined },
      { codigo: "456", descripcion: "Caja", categoria: "Cajas", stock: 0, costo: 80, activo: false, marca: undefined, unidad: undefined, multiplo: undefined },
    ]);
    expect(r.errores).toEqual([{ fila: 4, motivo: "Sin código o descripción" }]);
  });

  it("exige codigo y descripcion", () => {
    expect(mapCatalogCsv("nombre,precio\nx,1").errores[0].motivo).toMatch(/obligatorias/);
  });

  it("exportación de stock del ERP: salta el encabezado, ignora totales y normaliza unidades", () => {
    const csv = [
      "Executed at 24/11/2026 10:58:43;;;;",
      "Pexo SRL;;;;",
      "Listado de Stock;;;;",
      ";;;;",
      "Artículo;Descripción;Unidad;Stock;Costo",
      "JEL15081;Bastidor Mignon para Caja 5 x 5 -;UNI;40;171,29",
      "JEL60037;Inter Platinum 4 vías Cruz Unipolar 220Vca 10A Bl;UNI;100;1.104,66",
      "OVR0141;CAÑO CORRUGADO FLEX POLIP IGNIF GRIS K-75 - 3/4”;M;500;470,56",
      ";;;;0,00",
      "Filas ;104;;7.584,00;0,00",
      "Artículos ;104;;;",
    ].join("\n");
    const r = mapCatalogCsv(csv);
    expect(r.errores).toEqual([]);
    expect(r.rows.map((x) => [x.codigo, x.unidad, x.stock, x.costo])).toEqual([
      ["JEL15081", "unidad", 40, 171.29],
      ["JEL60037", "unidad", 100, 1104.66],
      ["OVR0141", "metro", 500, 470.56],
    ]);
  });
});
