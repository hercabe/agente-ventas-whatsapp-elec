// Parser de CSV + mapeo de columnas para importar el catálogo exportado del ERP.
// Puro (sin dependencias): lo usan la página /catalogo y scripts/import-products.ts.

export type ImportRow = {
  codigo: string;
  descripcion: string;
  marca?: string;
  categoria?: string;
  unidad?: string;
  multiplo?: number;
  stock?: number;
  costo?: number;
  activo?: boolean;
};

export type ParseResult = { rows: ImportRow[]; errores: { fila: number; motivo: string }[]; columnas: Record<string, string> };

/** Parsea CSV con comillas dobles; detecta ; , o tab como separador. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = [";", "\t", ","].sort((a, b) => count(firstLine, b) - count(firstLine, a))[0];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

function count(s: string, ch: string) {
  return s.split(ch).length - 1;
}

/** "1.234,56" | "1234.56" | "$ 1.234" | "1,5" → número. */
export function parseNumber(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  let s = raw.replace(/[^\d.,-]/g, "");
  if (!s) return undefined;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    // el último separador es el decimal
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma > -1) {
    s = s.replace(",", ".");
  } else if (lastDot > -1 && /^\-?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, ""); // "1.234" → miles
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

const ALIASES: Record<keyof ImportRow, string[]> = {
  codigo: ["codigo", "cod", "sku", "articulo", "id_articulo", "code"],
  descripcion: ["descripcion", "desc", "detalle", "nombre", "producto", "articulo_descripcion"],
  marca: ["marca", "fabricante", "brand"],
  categoria: ["categoria", "rubro", "familia", "grupo", "subrubro"],
  unidad: ["unidad", "um", "unidad_medida", "unidad_venta"],
  multiplo: ["multiplo", "presentacion", "contenido", "pack"],
  stock: ["stock", "existencia", "disponible", "cantidad"],
  costo: ["costo", "precio_costo", "costo_unitario", "costo_neto", "cost"],
  activo: ["activo", "habilitado", "estado"],
};

const normHeader = (h: string) =>
  h.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

// Unidades típicas de exportaciones de ERP → unidad de venta legible.
const UNIDADES: Record<string, string> = {
  uni: "unidad", un: "unidad", u: "unidad", unid: "unidad", unidad: "unidad", c_u: "unidad",
  m: "metro", mt: "metro", mts: "metro", metro: "metro", metros: "metro",
  rollo: "rollo", rol: "rollo", caja: "caja", cj: "caja", kg: "kg", par: "par",
};

// Filas de totales/pie que agregan los ERPs ("Filas;104", "Artículos;104", "Total…").
const FOOTER = /^(filas|art[ií]culos|totales?|subtotal|registros)$/i;

export function mapCatalogCsv(text: string): ParseResult {
  const all = parseCsv(text);
  // Los ERPs suelen anteponer líneas de título ("Listado de Stock", fecha…):
  // la fila de encabezados es la primera que tiene columnas de código y descripción.
  const headerIdx = all.findIndex((r) => {
    const h = r.map(normHeader);
    return h.some((x) => ALIASES.codigo.includes(x)) && h.some((x) => ALIASES.descripcion.includes(x));
  });
  const skipped = Math.max(0, headerIdx);
  const table = headerIdx >= 0 ? all.slice(headerIdx) : all;
  if (table.length < 2) return { rows: [], errores: [{ fila: 0, motivo: "El archivo no tiene filas de datos" }], columnas: {} };

  const headers = table[0].map(normHeader);
  const idx: Partial<Record<keyof ImportRow, number>> = {};
  const columnas: Record<string, string> = {};
  for (const key of Object.keys(ALIASES) as (keyof ImportRow)[]) {
    const i = headers.findIndex((h) => ALIASES[key].includes(h));
    if (i >= 0) {
      idx[key] = i;
      columnas[key] = table[0][i];
    }
  }
  if (idx.codigo === undefined || idx.descripcion === undefined) {
    return {
      rows: [],
      errores: [{ fila: 1, motivo: "Faltan las columnas obligatorias 'codigo' y 'descripcion'" }],
      columnas,
    };
  }

  const rows: ImportRow[] = [];
  const errores: ParseResult["errores"] = [];
  table.slice(1).forEach((cells, i) => {
    const fila = i + 2 + skipped;
    const get = (k: keyof ImportRow) => (idx[k] !== undefined ? cells[idx[k]!]?.trim() : undefined);
    const codigo = get("codigo");
    const descripcion = get("descripcion");
    if (codigo && FOOTER.test(codigo)) return;
    if (!codigo || !descripcion) {
      // Filas sin código ni descripción (vacías o de totales) se ignoran en silencio.
      if (codigo || descripcion) errores.push({ fila, motivo: "Sin código o descripción" });
      return;
    }
    const costoRaw = get("costo");
    const costo = parseNumber(costoRaw);
    if (costoRaw && costo === undefined) {
      errores.push({ fila, motivo: `Costo inválido: "${costoRaw}"` });
      return;
    }
    const activoRaw = get("activo")?.toLowerCase();
    rows.push({
      codigo,
      descripcion,
      marca: get("marca") || undefined,
      categoria: get("categoria") || undefined,
      unidad: (() => {
        const u = get("unidad");
        return u ? (UNIDADES[normHeader(u)] ?? u.toLowerCase()) : undefined;
      })(),
      multiplo: parseNumber(get("multiplo")),
      stock: parseNumber(get("stock")),
      costo,
      activo: activoRaw ? !["0", "no", "false", "inactivo", "baja"].includes(activoRaw) : undefined,
    });
  });
  return { rows, errores, columnas };
}
