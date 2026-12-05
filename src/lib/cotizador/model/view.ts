// Precios para mostrar en la tabla del cotizador (por opción y totales), calculados
// SIEMPRE con calcularPresupuesto. El guardado recalcula todo del lado del servidor.
import { calcularPresupuesto, type IvaModo, type Redondeo } from "../../pricing";
import { lineasCotizables } from "./ops";
import type { Propuesta } from "./types";

export type PriceCtx = { markupPct: number; ivaModo: IvaModo; ivaPct: number; redondeo?: Redondeo };

/** Precio unitario (como lo ve el cliente) de un costo dado, o null sin costo. */
export function precioUnitario(costo: number | null, ctx: PriceCtx): number | null {
  if (costo === null) return null;
  return calcularPresupuesto({ ...ctx, items: [{ costo, cantidad: 1 }] }).lineas[0].precioUnitario;
}

export type Resumen = {
  neto: number;
  iva: number;
  total: number;
  costoTotal: number;
  margenPct: number;
  /** Ganancia en pesos (neto − costo). */
  ganancia: number;
  lineas: number;
  sinStock: number;
};

export function resumen(p: Propuesta, ctx: PriceCtx): Resumen | null {
  const lineas = lineasCotizables(p)
    .map((r) => ({ r, o: r.opciones.find((x) => x.codigo === r.elegido) }))
    .filter((x): x is { r: (typeof x)["r"]; o: NonNullable<(typeof x)["o"]> } => Boolean(x.o && x.o.costo !== null));
  if (!lineas.length) return null;
  const res = calcularPresupuesto({ ...ctx, items: lineas.map(({ r, o }) => ({ costo: o.costo!, cantidad: r.cantidad })) });
  return {
    neto: res.neto,
    iva: res.iva,
    total: res.total,
    costoTotal: res.costoTotal,
    margenPct: res.margenPct,
    ganancia: Math.round((res.neto - res.costoTotal) * 100) / 100,
    lineas: lineas.length,
    sinStock: lineas.filter(({ r, o }) => o.stock < r.cantidad).length,
  };
}
