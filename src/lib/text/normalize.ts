// Normalización de texto del cliente para búsquedas y memoria de equivalencias.
// Módulo PURO compartido con el MCP cotizador: sin imports de Next ni "@/".
// Debe coincidir con public.normalize_search_text() en la migración catalog_pricing.

/** minúsculas, sin acentos, coma decimal → punto, espacios colapsados. */
export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/(\d),(\d)/g, "$1.$2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Clave para la memoria de equivalencias: normaliza y además quita la cantidad
 * inicial y signos, para que "10 m cable 2,5 celeste" y "cable 2.5 celeste" coincidan.
 * La cantidad se guarda aparte en el renglón; la equivalencia es texto → producto.
 */
export function normalizeCustomerText(text: string): string {
  return normalizeSearchText(text)
    .replace(/^\s*\d+([.]\d+)?\s*(x|u|un|unid|unidades|m|mts?|metros?|rollos?|cajas?)?\s+/, "")
    .replace(/[^\p{L}\p{N}.\s/x-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
