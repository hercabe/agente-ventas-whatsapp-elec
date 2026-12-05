// Orden de las opciones de un renglón según el criterio del negocio:
//   1. que se pueda cotizar (activo y con costo cargado),
//   2. que haya stock para la cantidad pedida (o al menos algo de stock),
//   3. lo que el humano ya eligió antes para un pedido parecido (aprendizaje),
//   4. la más barata (menor costo → menor precio al cliente con cualquier lista).
import type { Opcion } from "./types";

export const cotizable = (o: Opcion) => o.activo && o.costo !== null;

export function rankOpciones(opciones: Opcion[], cantidad: number): Opcion[] {
  const key = (o: Opcion) => [
    cotizable(o) ? 1 : 0,
    o.stock >= cantidad ? 2 : o.stock > 0 ? 1 : 0,
    o.aprendido,
    // Menor costo primero (negado para ordenar de mayor a menor como el resto de las claves).
    -(o.costo ?? Number.MAX_SAFE_INTEGER),
  ];
  return [...opciones].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
    return a.codigo.localeCompare(b.codigo);
  });
}

/** Código recomendado: la primera opción cotizable del orden anterior. */
export function recomendar(opciones: Opcion[], cantidad: number): string | null {
  return rankOpciones(opciones, cantidad).find(cotizable)?.codigo ?? null;
}

/** Etiquetas cortas para mostrar junto a cada opción. */
export function etiquetas(o: Opcion, cantidad: number, todas: Opcion[]): string[] {
  const out: string[] = [];
  if (!o.activo) out.push("inactivo");
  if (o.costo === null) out.push("sin costo");
  if (o.stock <= 0) out.push("sin stock");
  else if (o.stock < cantidad) out.push("stock parcial");
  if (o.aprendido > 0) out.push(`elegido ${o.aprendido}×`);
  const conCosto = todas.filter((x) => cotizable(x) && x.stock >= cantidad);
  if (cotizable(o) && o.stock >= cantidad && conCosto.length > 1) {
    const max = Math.max(...conCosto.map((x) => x.costo!));
    const min = Math.min(...conCosto.map((x) => x.costo!));
    if (max !== min && o.costo === min) out.push("más barato");
  }
  if (o.costo_desactualizado) out.push("costo viejo");
  return out;
}
