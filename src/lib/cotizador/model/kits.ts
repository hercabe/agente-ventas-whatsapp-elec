// Kits / combos: qué adicionales sugerir para cada renglón. Módulo PURO.
// Un kit se dispara por palabras clave (todas deben aparecer en el texto del renglón
// o en su interpretación, normalizados) y/o por un producto que esté entre las opciones.
import { normalizeSearchText } from "../../text/normalize";
import type { Opcion, Propuesta, Renglon, SugerenciaKit } from "./types";

export type KitDef = {
  id: string;
  nombre: string;
  /** Palabras clave ya normalizadas (normalize_search_text). */
  disparador_texto: string | null;
  disparador_product_id: string | null;
  items: { product_id: string; codigo: string; cantidad: number; nota: string | null }[];
};

export function kitAplica(kit: KitDef, r: Renglon): boolean {
  if (kit.disparador_product_id && r.opciones.some((o) => o.product_id === kit.disparador_product_id)) return true;
  const claves = (kit.disparador_texto ?? "").split(" ").filter(Boolean);
  if (!claves.length) return false;
  const texto = normalizeSearchText(`${r.texto_cliente} ${r.interpretacion ?? ""}`);
  return claves.every((k) => texto.includes(k));
}

/**
 * Recalcula `kits` (sugerencias) de cada renglón que no sea adicional. No sugiere un
 * producto que ya está elegido en otro renglón ni entre las opciones del propio renglón.
 */
export function sugerirKits(p: Propuesta, kits: KitDef[], opciones: Map<string, Opcion>): Propuesta {
  const elegidos = new Set(p.renglones.filter((r) => !r.quitado && !r.adicional_de).flatMap((r) => r.opciones.filter((o) => o.codigo === r.elegido).map((o) => o.codigo)));
  const renglones = p.renglones.map((r) => {
    if (r.adicional_de) return r.kits?.length ? { ...r, kits: [] } : r;
    const propios = new Set(r.opciones.map((o) => o.codigo));
    const out: SugerenciaKit[] = [];
    const vistos = new Set<string>();
    for (const k of kits) {
      if (!kitAplica(k, r)) continue;
      for (const it of k.items) {
        const o = opciones.get(it.codigo);
        if (!o || vistos.has(it.codigo) || propios.has(it.codigo) || elegidos.has(it.codigo)) continue;
        vistos.add(it.codigo);
        out.push({ kit_id: k.id, kit_nombre: k.nombre, cantidad_por_unidad: it.cantidad, opcion: { ...o, origen: "kit" }, nota: it.nota });
      }
    }
    return { ...r, kits: out };
  });
  return { ...p, renglones };
}

/** Cantidad sugerida del adicional según la cantidad del renglón base. */
export const cantidadAdicional = (base: number, porUnidad: number) => Math.max(1, Math.ceil(base * porUnidad - 1e-9));
