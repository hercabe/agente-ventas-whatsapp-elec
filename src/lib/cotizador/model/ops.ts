// Cambios sobre la propuesta. Los usa la tabla (clics del humano) y el chat (la IA
// traduce lo que pide el humano a estas mismas operaciones). Módulo PURO.
import { recomendar } from "./rank";
import type { Opcion, Propuesta, Renglon } from "./types";

export type Op =
  | { op: "elegir"; renglon: string; codigo: string }
  | { op: "cantidad"; renglon: string; cantidad: number }
  | { op: "quitar"; renglon: string }
  | { op: "restaurar"; renglon: string }
  | { op: "descartar_opcion"; renglon: string; codigo: string }
  | { op: "agregar_opcion"; renglon: string; opcion: Opcion; elegir?: boolean }
  | { op: "agregar_renglon"; renglon: Renglon }
  | { op: "duda"; renglon: string; texto: string | null };

export type ApplyResult = { propuesta: Propuesta; cambios: string[]; errores: string[] };

const label = (r: Renglon, idx: number) => `#${idx + 1} "${r.texto_cliente}"`;

export function applyOps(p: Propuesta, ops: Op[]): ApplyResult {
  const renglones = p.renglones.map((r) => ({ ...r, opciones: [...r.opciones], descartados: [...r.descartados] }));
  const cambios: string[] = [];
  const errores: string[] = [];

  for (const o of ops) {
    if (o.op === "agregar_renglon") {
      if (renglones.some((r) => r.id === o.renglon.id)) {
        errores.push(`Ya existe el renglón ${o.renglon.id}`);
        continue;
      }
      renglones.push(o.renglon);
      cambios.push(`Agregado ${label(o.renglon, renglones.length - 1)}`);
      continue;
    }
    const idx = renglones.findIndex((r) => r.id === o.renglon);
    if (idx < 0) {
      errores.push(`Renglón inexistente: ${o.renglon}`);
      continue;
    }
    const r = renglones[idx];
    const name = label(r, idx);
    switch (o.op) {
      case "elegir": {
        const opt = r.opciones.find((x) => x.codigo === o.codigo);
        if (!opt) {
          errores.push(`${name}: el código ${o.codigo} no está entre las opciones`);
          break;
        }
        if (opt.costo === null) {
          errores.push(`${name}: ${o.codigo} no tiene costo cargado, no se puede cotizar`);
          break;
        }
        if (r.elegido !== o.codigo) {
          r.elegido = o.codigo;
          r.quitado = false;
          cambios.push(`${name}: elegido ${opt.codigo}${opt.marca ? ` (${opt.marca})` : ""}`);
        }
        break;
      }
      case "cantidad": {
        if (!(o.cantidad > 0) || !Number.isFinite(o.cantidad)) {
          errores.push(`${name}: cantidad inválida`);
          break;
        }
        if (r.cantidad !== o.cantidad) {
          r.cantidad = o.cantidad;
          cambios.push(`${name}: cantidad ${o.cantidad}`);
        }
        break;
      }
      case "quitar":
        if (!r.quitado) {
          r.quitado = true;
          cambios.push(`${name}: quitado del presupuesto`);
        }
        break;
      case "restaurar":
        if (r.quitado) {
          r.quitado = false;
          cambios.push(`${name}: vuelve al presupuesto`);
        }
        break;
      case "descartar_opcion": {
        const opt = r.opciones.find((x) => x.codigo === o.codigo);
        if (!opt) {
          errores.push(`${name}: el código ${o.codigo} no está entre las opciones`);
          break;
        }
        r.opciones = r.opciones.filter((x) => x.codigo !== o.codigo);
        if (!r.descartados.includes(opt.product_id)) r.descartados.push(opt.product_id);
        if (r.elegido === o.codigo) r.elegido = recomendar(r.opciones, r.cantidad);
        cambios.push(`${name}: ${o.codigo} descartado (no es equivalente)`);
        break;
      }
      case "agregar_opcion": {
        const exists = r.opciones.some((x) => x.codigo === o.opcion.codigo);
        if (!exists) {
          r.opciones.push(o.opcion);
          r.descartados = r.descartados.filter((d) => d !== o.opcion.product_id);
          cambios.push(`${name}: nueva opción ${o.opcion.codigo}${o.opcion.marca ? ` (${o.opcion.marca})` : ""}`);
        }
        if (o.elegir && o.opcion.costo !== null && r.elegido !== o.opcion.codigo) {
          r.elegido = o.opcion.codigo;
          r.quitado = false;
          cambios.push(`${name}: elegido ${o.opcion.codigo}`);
        }
        break;
      }
      case "duda":
        r.dudas = o.texto?.trim() || null;
        cambios.push(r.dudas ? `${name}: duda anotada` : `${name}: duda resuelta`);
        break;
    }
  }
  return { propuesta: { ...p, renglones }, cambios, errores };
}

/** Renglones que entran al presupuesto (no quitados y con producto elegido). */
export const lineasCotizables = (p: Propuesta) => p.renglones.filter((r) => !r.quitado && r.elegido);

/** Renglones que todavía bloquean el guardado. */
export function pendientes(p: Propuesta): string[] {
  return p.renglones.flatMap((r, i) => (!r.quitado && !r.elegido ? [`#${i + 1} "${r.texto_cliente}" no tiene producto elegido`] : []));
}
