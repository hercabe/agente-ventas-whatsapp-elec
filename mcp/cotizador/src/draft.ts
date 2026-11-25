// Armado de líneas con precio para calcular_precios / guardar_borrador.
// Los precios SIEMPRE salen de calcularPresupuesto (src/lib/pricing.ts): nunca
// se aceptan precios calculados por el modelo.
import { calcularPresupuesto, type IvaModo, type Redondeo } from "../../../src/lib/pricing.ts";
import { normalizeCustomerText } from "../../../src/lib/text/normalize.ts";
import type { Costo, Producto, Stock } from "../../../src/lib/stock/types.ts";

export type DraftItemInput = {
  codigo: string;
  cantidad: number;
  renglon_id?: string;
  renglon_cliente?: string;
  /** Código que Claude propuso originalmente (si el humano lo cambió). */
  propuesto_codigo?: string;
  precio_unitario_manual?: number;
  es_alternativa?: boolean;
  confianza?: "alta" | "media" | "baja";
  origen?: "equivalencia" | "regla" | "busqueda" | "manual";
  dudas?: string;
};

export type PricedDraft = {
  lineas: {
    codigo: string;
    descripcion: string;
    unidad: string;
    cantidad: number;
    precio_unitario: number;
    subtotal: number;
    costo_unitario: number;
    margen_pct: number;
    bajo_costo: boolean;
    sin_stock: boolean;
    es_alternativa: boolean;
    manual: boolean;
  }[];
  neto: number;
  iva: number;
  total: number;
  costo_total: number;
  margen_pct: number;
  advertencias: string[];
  /** Payload listo para save_quote_draft. */
  rpcItems: Record<string, unknown>[];
};

export type PricingContext = {
  markupPct: number;
  listaNombre: string;
  avisoSinMargen: boolean;
  ivaModo: IvaModo;
  ivaPct: number;
  redondeo?: Redondeo;
};

export function priceDraft(
  items: DraftItemInput[],
  catalog: { productos: Producto[]; costos: Costo[]; stock: Stock[] },
  ctx: PricingContext,
): PricedDraft {
  if (!items.length) throw new Error("No hay ítems para cotizar");
  const prodByCode = new Map(catalog.productos.map((p) => [p.codigo, p]));
  const costByCode = new Map(catalog.costos.map((c) => [c.codigo, c]));
  const stockByCode = new Map(catalog.stock.map((s) => [s.codigo, s]));

  const faltantes = items.filter((i) => !prodByCode.has(i.codigo)).map((i) => i.codigo);
  if (faltantes.length) throw new Error(`Códigos inexistentes en el catálogo: ${faltantes.join(", ")}`);
  const sinCosto = items.filter((i) => !costByCode.has(i.codigo)).map((i) => i.codigo);
  if (sinCosto.length) throw new Error(`Productos sin costo cargado (no se pueden cotizar): ${sinCosto.join(", ")}`);

  // Las alternativas se cotizan pero no suman al total.
  const principales = items.filter((i) => !i.es_alternativa);
  if (!principales.length) throw new Error("Todas las líneas son alternativas: falta al menos una línea principal");

  const priceOf = (list: DraftItemInput[]) =>
    calcularPresupuesto({
      markupPct: ctx.markupPct,
      ivaModo: ctx.ivaModo,
      ivaPct: ctx.ivaPct,
      redondeo: ctx.redondeo,
      items: list.map((i) => ({
        costo: costByCode.get(i.codigo)!.costo,
        cantidad: i.cantidad,
        precioUnitarioManual: i.precio_unitario_manual,
      })),
    });

  const main = priceOf(principales);
  const alts = items.some((i) => i.es_alternativa) ? priceOf(items.filter((i) => i.es_alternativa)) : null;

  let iMain = 0;
  let iAlt = 0;
  const lineas = items.map((item) => {
    const l = item.es_alternativa ? alts!.lineas[iAlt++] : main.lineas[iMain++];
    const p = prodByCode.get(item.codigo)!;
    const disponible = stockByCode.get(item.codigo)?.disponible ?? 0;
    return {
      codigo: p.codigo,
      descripcion: p.descripcion,
      unidad: p.unidad,
      cantidad: item.cantidad,
      precio_unitario: l.precioUnitario,
      subtotal: l.subtotal,
      costo_unitario: l.costoUnitario,
      margen_pct: l.margenPct,
      bajo_costo: l.bajoCosto,
      sin_stock: disponible < item.cantidad,
      es_alternativa: Boolean(item.es_alternativa),
      manual: l.manual,
    };
  });

  const advertencias: string[] = [];
  if (main.sinMargen || ctx.avisoSinMargen) advertencias.push(`⚠️ ${ctx.listaNombre} es venta SIN MARGEN (al costo).`);
  for (const l of lineas.filter((x) => x.bajo_costo)) advertencias.push(`⚠️ ${l.codigo} queda por debajo del costo.`);
  for (const l of lineas.filter((x) => x.sin_stock && !x.es_alternativa))
    advertencias.push(`Sin stock suficiente: ${l.codigo} (pedido ${l.cantidad}).`);
  for (const p of catalog.productos.filter((x) => !x.activo && items.some((i) => i.codigo === x.codigo)))
    advertencias.push(`Producto inactivo: ${p.codigo}.`);

  const rpcItems = items.map((item, idx) => {
    const p = prodByCode.get(item.codigo)!;
    const propuesto = item.propuesto_codigo ? prodByCode.get(item.propuesto_codigo) : undefined;
    return {
      renglon_id: item.renglon_id ?? null,
      renglon_cliente: item.renglon_cliente ?? null,
      texto_normalizado: item.renglon_cliente ? normalizeCustomerText(item.renglon_cliente) : null,
      product_id: p.id,
      propuesto_product_id: propuesto?.id ?? p.id,
      cantidad: item.cantidad,
      precio_unitario: lineas[idx].precio_unitario,
      subtotal: lineas[idx].subtotal,
      sin_stock: lineas[idx].sin_stock,
      es_alternativa: lineas[idx].es_alternativa,
      confianza: item.confianza ?? null,
      origen: item.origen ?? null,
      dudas: item.dudas ?? null,
    };
  });

  return {
    lineas,
    neto: main.neto,
    iva: main.iva,
    total: main.total,
    costo_total: main.costoTotal,
    margen_pct: main.margenPct,
    advertencias,
    rpcItems,
  };
}

/** Para mostrar ambos al humano: markup sobre costo vs margen sobre venta. */
export { markupToMargenPct } from "../../../src/lib/pricing.ts";
