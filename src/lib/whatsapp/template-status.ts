/**
 * Con varios números en distintas cuentas de Meta (WABA), una plantilla existe una vez por WABA.
 * Se guarda una sola fila por plantilla con el estado "peor": solo es APPROVED si está aprobada en
 * todas las WABA (si no, el bot podría intentar usarla desde un número donde no existe).
 * `undefined` = la plantilla no existe en esa WABA → cuenta como PENDING.
 */
const PRIORITY = ["REJECTED", "DISABLED", "PAUSED", "IN_APPEAL", "PENDING", "DRAFT"];

export function aggregateTemplateStatus(perWaba: (string | undefined)[]): string {
  if (!perWaba.length) return "PENDING";
  const statuses = perWaba.map((s) => (s ?? "PENDING").toUpperCase());
  if (statuses.every((s) => s === "APPROVED")) return "APPROVED";
  const rest = statuses.filter((s) => s !== "APPROVED");
  return PRIORITY.find((p) => rest.includes(p)) ?? rest[0];
}

/** Estado combinado a partir del mapa { wabaId: status } y las WABA de los números activos. */
export function statusFromWabaMap(map: Record<string, string>, wabaIds: string[]): string {
  return aggregateTemplateStatus(wabaIds.map((w) => map[w]));
}
