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
  | { op: "duda"; renglon: string; texto: string | null }
  /** Precio unitario NETO fijado a mano (null = volver a la lista). Solo humano: el chat no lo expone. */
  | { op: "precio"; renglon: string; precio: number | null }
  /** Agrega un producto adicional (kit/combo) colgado del renglón `base`. */
  | { op: "agregar_adicional"; base: string; opcion: Opcion; cantidad: number; kit_id: string | null }
  /** Saca un adicional (lo elimina, no lo deja "quitado"). */
  | { op: "quitar_adicional"; renglon: string };

/** id determinístico del renglón adicional (evita duplicar el mismo producto en el mismo base). */
export const adicionalId = (base: string, codigo: string) => `adic:${base}:${codigo}`;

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
    if (o.op === "agregar_adicional") {
      const bi = renglones.findIndex((r) => r.id === o.base);
      if (bi < 0) {
        errores.push(`Renglón inexistente: ${o.base}`);
        continue;
      }
      const id = adicionalId(o.base, o.opcion.codigo);
      if (renglones.some((r) => r.id === id)) {
        errores.push(`${o.opcion.codigo} ya está agregado como adicional de ${label(renglones[bi], bi)}`);
        continue;
      }
      if (!(o.cantidad > 0) || !Number.isFinite(o.cantidad)) {
        errores.push(`${label(renglones[bi], bi)}: cantidad inválida para el adicional`);
        continue;
      }
      const nuevo: Renglon = {
        id,
        texto_cliente: o.opcion.descripcion,
        cantidad: o.cantidad,
        unidad: null,
        interpretacion: `Adicional de #${bi + 1} “${renglones[bi].texto_cliente}”`,
        opciones: [o.opcion],
        elegido: o.opcion.costo !== null ? o.opcion.codigo : null,
        recomendado: o.opcion.codigo,
        descartados: [],
        confianza: "alta",
        dudas: null,
        quitado: false,
        adicional_de: o.base,
        kit_id: o.kit_id,
      };
      // Va debajo del base y de sus otros adicionales.
      let at = bi + 1;
      while (at < renglones.length && renglones[at].adicional_de === o.base) at++;
      renglones.splice(at, 0, nuevo);
      cambios.push(`${label(renglones[bi], bi)}: agregado ${o.opcion.codigo} como adicional (kit/combo)`);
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
      case "precio": {
        if (o.precio === null) {
          if (r.precio_manual != null) {
            r.precio_manual = null;
            cambios.push(`${name}: vuelve al precio de la lista`);
          }
          break;
        }
        if (!(o.precio > 0) || !Number.isFinite(o.precio)) {
          errores.push(`${name}: precio inválido`);
          break;
        }
        r.precio_manual = o.precio;
        cambios.push(`${name}: precio fijado a mano`);
        break;
      }
      case "quitar_adicional":
        if (!r.adicional_de) {
          errores.push(`${name}: no es un adicional`);
          break;
        }
        renglones.splice(idx, 1);
        cambios.push(`${name}: adicional eliminado`);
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
