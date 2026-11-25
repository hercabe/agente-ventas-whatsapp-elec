// =============================================================================
// Snapshot aprobado + mensaje de WhatsApp del presupuesto (puro, testeable).
// La "vista previa exacta" del dashboard y el envío del bot usan ESTA función:
// lo que se aprueba es exactamente lo que se envía.
// Nunca incluye costos, markups, márgenes ni el nombre/número de lista (BRIEF §11).
// =============================================================================

export type QuoteLineForCustomer = {
  codigo: string | null;
  descripcion: string;
  unidad: string | null;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  es_alternativa: boolean;
  sin_stock: boolean;
};

export type ApprovedSnapshot = {
  version: 1;
  numero: number;
  revision: number;
  actualizado: boolean;
  fecha: string; // ISO
  negocio: { nombre: string };
  cliente: { nombre: string | null; razon_social: string | null; cuit: string | null };
  lineas: QuoteLineForCustomer[];
  iva_modo: "mas_iva" | "iva_incluido";
  iva_pct: number;
  neto: number;
  iva: number;
  total: number;
  validez_hasta: string | null; // YYYY-MM-DD
  condiciones: string | null;
  /** Mensaje(s) exactos a enviar (WhatsApp corta en 4096 caracteres). */
  mensajes: string[];
};

export type SnapshotInput = {
  numero: number;
  revision: number;
  /** true si ya se había enviado una revisión anterior al cliente. */
  actualizado: boolean;
  fecha?: Date;
  negocio: { nombre: string };
  cliente: { nombre: string | null; razon_social: string | null; cuit: string | null };
  lineas: (Omit<Partial<QuoteLineForCustomer>, "descripcion" | "cantidad" | "precio_unitario" | "subtotal"> & { descripcion: string; cantidad: number | string; precio_unitario: number | string; subtotal: number | string })[];
  iva_modo: "mas_iva" | "iva_incluido";
  iva_pct: number | string;
  neto: number | string;
  iva: number | string;
  total: number | string;
  validez_hasta: string | null;
  condiciones: string | null;
};

const MAX_WA = 4000; // margen bajo el límite de 4096

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2 });
const qty = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 3 });
const fmtMoney = (n: number) => money.format(n).replace(/ /g, " ");
const fmtDate = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};

export function buildApprovedSnapshot(input: SnapshotInput): ApprovedSnapshot {
  const fecha = (input.fecha ?? new Date()).toISOString();
  const base: Omit<ApprovedSnapshot, "mensajes"> = {
    version: 1,
    numero: input.numero,
    revision: input.revision,
    actualizado: input.actualizado,
    fecha,
    negocio: { nombre: input.negocio.nombre },
    cliente: { nombre: input.cliente.nombre, razon_social: input.cliente.razon_social, cuit: input.cliente.cuit },
    lineas: input.lineas.map((l) => ({
      codigo: l.codigo ?? null,
      descripcion: l.descripcion,
      unidad: l.unidad ?? null,
      cantidad: Number(l.cantidad),
      precio_unitario: Number(l.precio_unitario),
      subtotal: Number(l.subtotal),
      es_alternativa: Boolean(l.es_alternativa),
      sin_stock: Boolean(l.sin_stock),
    })),
    iva_modo: input.iva_modo,
    iva_pct: Number(input.iva_pct),
    neto: Number(input.neto),
    iva: Number(input.iva),
    total: Number(input.total),
    validez_hasta: input.validez_hasta,
    condiciones: input.condiciones,
  };
  return { ...base, mensajes: splitWhatsAppText(renderQuoteMessage(base)) };
}

export function renderQuoteMessage(s: Omit<ApprovedSnapshot, "mensajes">): string {
  const out: string[] = [];
  const cliente = s.cliente.razon_social ?? s.cliente.nombre;
  out.push(`*${s.negocio.nombre}*`);
  out.push(`*Presupuesto #${s.numero}*${s.actualizado ? " (actualizado)" : ""}`);
  if (cliente) out.push(`Cliente: ${cliente}${s.cliente.cuit ? ` · CUIT ${s.cliente.cuit}` : ""}`);
  out.push(`Fecha: ${fmtDate(s.fecha)}${s.validez_hasta ? ` · Válido hasta el ${fmtDate(s.validez_hasta)}` : ""}`);
  out.push("");

  const suf = s.iva_modo === "mas_iva" ? " + IVA" : "";
  const principales = s.lineas.filter((l) => !l.es_alternativa);
  const alternativas = s.lineas.filter((l) => l.es_alternativa);
  const line = (l: QuoteLineForCustomer, prefix: string) =>
    `${prefix} ${l.descripcion}${l.codigo ? ` (${l.codigo})` : ""}\n   ${qty.format(l.cantidad)} ${l.unidad ?? "u."} × ${fmtMoney(l.precio_unitario)}${suf} = ${fmtMoney(l.subtotal)}${l.sin_stock ? "  _(a pedido)_" : ""}`;

  principales.forEach((l, i) => out.push(line(l, `${i + 1}.`)));

  if (alternativas.length) {
    out.push("");
    out.push("_Opcionales / alternativas (no incluidas en el total):_");
    alternativas.forEach((l) => out.push(line(l, "•")));
  }

  out.push("");
  if (s.iva_modo === "mas_iva") {
    out.push(`Subtotal: ${fmtMoney(s.neto)}`);
    out.push(`IVA ${qty.format(s.iva_pct)}%: ${fmtMoney(s.iva)}`);
    out.push(`*Total: ${fmtMoney(s.total)}*`);
  } else {
    out.push(`*Total (IVA incluido): ${fmtMoney(s.total)}*`);
  }

  if (principales.some((l) => l.sin_stock)) {
    out.push("");
    out.push("_Los ítems marcados (a pedido) no están en stock; te confirmamos el plazo de entrega._");
  }
  if (s.condiciones) {
    out.push("");
    out.push(`Condiciones: ${s.condiciones}`);
  }
  out.push("");
  out.push("Para confirmar o hacer cambios, respondé este mensaje.");
  return out.join("\n");
}

/** Corta en mensajes ≤ MAX_WA respetando saltos de línea. */
export function splitWhatsAppText(text: string, max = MAX_WA): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let current = "";
  for (const ln of text.split("\n")) {
    const candidate = current ? `${current}\n${ln}` : ln;
    if (candidate.length > max && current) {
      parts.push(current);
      current = ln;
    } else current = candidate;
  }
  if (current) parts.push(current);
  return parts.flatMap((p) => (p.length <= max ? [p] : p.match(new RegExp(`[\\s\\S]{1,${max}}`, "g")) ?? []));
}
