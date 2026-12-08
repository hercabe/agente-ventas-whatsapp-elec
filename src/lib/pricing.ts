// =============================================================================
// Única fuente de precios del sistema (ARQUITECTURA §1, regla 1).
// Módulo PURO compartido con el MCP cotizador: sin imports de Next ni "@/".
//
//   precio_neto_unitario = costo × (1 + markup%)        ← markup sobre costo, no margen
//   + IVA:        los precios se muestran netos y el IVA se suma al total
//   IVA incluido: los precios mostrados ya incluyen IVA
//
// Todo se calcula en centavos enteros para evitar errores de punto flotante.
// =============================================================================

export type IvaModo = "mas_iva" | "iva_incluido";

export type Redondeo = {
  /** A qué múltiplo redondear el precio mostrado. */
  modo: "none" | "unidad" | "decena" | "centena";
  /** unitario: redondea cada precio unitario mostrado. total: solo el total final. */
  aplicar: "unitario" | "total";
  /** Por defecto al más cercano. */
  direccion?: "cercano" | "arriba";
};

export type PricingItem = {
  costo: number; // costo unitario (neto, sin IVA)
  cantidad: number;
  /**
   * Excepción por línea: precio unitario fijado a mano, expresado en la misma base
   * que se muestra al cliente (neto si mas_iva, final si iva_incluido).
   */
  precioUnitarioManual?: number;
};

export type PricingInput = {
  items: PricingItem[];
  markupPct: number;
  ivaModo: IvaModo;
  ivaPct: number;
  redondeo?: Redondeo;
};

export type PricingLine = {
  /** Precio unitario tal como lo ve el cliente (neto o final según ivaModo). */
  precioUnitario: number;
  /** precioUnitario × cantidad. */
  subtotal: number;
  precioUnitarioNeto: number;
  costoUnitario: number;
  costoTotal: number;
  /** Margen sobre venta de la línea, sobre precios netos. */
  margenPct: number;
  bajoCosto: boolean;
  manual: boolean;
};

export type PricingResult = {
  lineas: PricingLine[];
  /** Suma sin IVA. */
  neto: number;
  iva: number;
  /** Lo que paga el cliente. */
  total: number;
  costoTotal: number;
  markupPct: number;
  /** Margen sobre venta del presupuesto (neto vs costo). */
  margenPct: number;
  /** Lista al costo (markup 0 %): requiere aviso antes de confirmar. */
  sinMargen: boolean;
  lineasBajoCosto: number;
  ivaModo: IvaModo;
  ivaPct: number;
};

const STEP_CENTS: Record<Redondeo["modo"], number> = {
  none: 1,
  unidad: 100,
  decena: 1_000,
  centena: 10_000,
};

const toCents = (n: number) => Math.round(n * 100);
const fromCents = (c: number) => c / 100;

function roundTo(cents: number, redondeo: Redondeo | undefined): number {
  const step = STEP_CENTS[redondeo?.modo ?? "none"];
  if (step === 1) return Math.round(cents);
  return redondeo?.direccion === "arriba"
    ? Math.ceil(cents / step) * step
    : Math.round(cents / step) * step;
}

function margen(netoCents: number, costoCents: number): number {
  if (netoCents <= 0) return 0;
  return Math.round(((netoCents - costoCents) / netoCents) * 10_000) / 100;
}

export function calcularPresupuesto(input: PricingInput): PricingResult {
  const { items, markupPct, ivaModo, ivaPct } = input;
  if (!Number.isFinite(markupPct) || markupPct < 0) throw new Error("markupPct inválido");
  if (!Number.isFinite(ivaPct) || ivaPct < 0) throw new Error("ivaPct inválido");

  const ivaFactor = 1 + ivaPct / 100;
  const roundUnit = input.redondeo?.aplicar === "unitario" ? input.redondeo : undefined;

  const lineas: PricingLine[] = items.map((item, i) => {
    if (!Number.isFinite(item.costo) || item.costo < 0) throw new Error(`Costo inválido en línea ${i + 1}`);
    if (!Number.isFinite(item.cantidad) || item.cantidad <= 0) throw new Error(`Cantidad inválida en línea ${i + 1}`);

    const costoCents = toCents(item.costo);
    const manual = item.precioUnitarioManual !== undefined;

    let unitDisplayCents: number;
    if (manual) {
      unitDisplayCents = toCents(item.precioUnitarioManual!);
    } else {
      const netoCents = costoCents * (1 + markupPct / 100);
      const display = ivaModo === "iva_incluido" ? netoCents * ivaFactor : netoCents;
      unitDisplayCents = roundTo(display, roundUnit);
    }

    const unitNetoCents =
      ivaModo === "iva_incluido" ? Math.round(unitDisplayCents / ivaFactor) : unitDisplayCents;
    const subtotalCents = Math.round(unitDisplayCents * item.cantidad);
    const costoTotalCents = Math.round(costoCents * item.cantidad);
    const netoLineaCents = Math.round(unitNetoCents * item.cantidad);

    return {
      precioUnitario: fromCents(unitDisplayCents),
      subtotal: fromCents(subtotalCents),
      precioUnitarioNeto: fromCents(unitNetoCents),
      costoUnitario: fromCents(costoCents),
      costoTotal: fromCents(costoTotalCents),
      margenPct: margen(netoLineaCents, costoTotalCents),
      bajoCosto: unitNetoCents < costoCents,
      manual,
    };
  });

  const sumDisplay = lineas.reduce((acc, l) => acc + toCents(l.subtotal), 0);
  const costoTotalCents = lineas.reduce((acc, l) => acc + toCents(l.costoTotal), 0);
  const roundTotal = input.redondeo?.aplicar === "total" ? input.redondeo : undefined;

  let netoCents: number;
  let totalCents: number;
  if (ivaModo === "mas_iva") {
    netoCents = sumDisplay;
    totalCents = roundTo(netoCents + Math.round((netoCents * ivaPct) / 100), roundTotal);
  } else {
    totalCents = roundTo(sumDisplay, roundTotal);
    netoCents = Math.round(totalCents / ivaFactor);
  }
  const ivaCents = totalCents - netoCents;

  return {
    lineas,
    neto: fromCents(netoCents),
    iva: fromCents(ivaCents),
    total: fromCents(totalCents),
    costoTotal: fromCents(costoTotalCents),
    markupPct,
    margenPct: margen(netoCents, costoTotalCents),
    sinMargen: markupPct === 0,
    lineasBajoCosto: lineas.filter((l) => l.bajoCosto).length,
    ivaModo,
    ivaPct,
  };
}

/**
 * Precio fijado a mano: se guarda NETO (sin IVA) para no depender del modo de IVA
 * elegido. Estas dos funciones lo pasan a/desde la base que ve el cliente, que es
 * la que espera `precioUnitarioManual`.
 */
export function precioManualADisplay(netoUnitario: number, ivaModo: IvaModo, ivaPct: number): number {
  const factor = ivaModo === "iva_incluido" ? 1 + ivaPct / 100 : 1;
  return fromCents(Math.round(netoUnitario * 100 * factor));
}

export function precioDisplayANeto(displayUnitario: number, ivaModo: IvaModo, ivaPct: number): number {
  // Sin redondear a centavos: así display → neto → display vuelve exacto.
  return ivaModo === "iva_incluido" ? displayUnitario / (1 + ivaPct / 100) : displayUnitario;
}

/** Margen sobre venta equivalente a un markup sobre costo (para mostrar ambos en la UI). */
export function markupToMargenPct(markupPct: number): number {
  return Math.round((markupPct / (100 + markupPct)) * 10_000) / 100;
}
