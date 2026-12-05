/** "JEL=Jeluz" (una por línea) → {"JEL": "Jeluz"}. Prefijos en mayúsculas. */
export function parseBrandPrefixes(text: string): { map: Record<string, string>; errores: string[] } {
  const map: Record<string, string> = {};
  const errores: string[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const m = line.match(/^([A-Za-z0-9._-]{1,12})\s*[=:]\s*(.{1,60})$/);
    if (!m) errores.push(`Línea ${i + 1}: "${line}" (formato: PREFIJO=Marca)`);
    else map[m[1].toUpperCase()] = m[2].trim();
  });
  return { map, errores };
}
