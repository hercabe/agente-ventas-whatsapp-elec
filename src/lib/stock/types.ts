// Contrato del conector de stock/costo (ARQUITECTURA §1).
// Módulo PURO compartido con el MCP cotizador. Las tools de la mesa de cotización
// no saben si atrás hay Supabase (v1) o el ERP (futuro).

export type Producto = {
  id: string;
  codigo: string;
  descripcion: string;
  marca: string | null;
  categoria: string | null;
  unidad: string;
  multiplo: number;
  activo: boolean;
  score?: number;
};

export type Stock = { codigo: string; disponible: number; actualizadoAt: string | null };

export type Costo = { codigo: string; costo: number; actualizadoAt: string };

export type PresupuestoErpLinea = {
  codigo: string;
  descripcion: string;
  cantidad: number;
  precioUnitario: number;
};

export type PresupuestoErp = {
  numero: string;
  lineas: PresupuestoErpLinea[];
  total: number;
  lista?: string;
  ivaModo?: "mas_iva" | "iva_incluido";
};

export type BorradorErp = {
  cliente: { nombre: string | null; telefono: string; cuit?: string | null };
  lineas: PresupuestoErpLinea[];
  lista: string;
  ivaModo: "mas_iva" | "iva_incluido";
};

export interface StockCostProvider {
  readonly nombre: string;
  buscar(texto: string, opciones?: { limit?: number; incluirInactivos?: boolean }): Promise<Producto[]>;
  porCodigos(codigos: string[]): Promise<Producto[]>;
  stock(codigos: string[]): Promise<Stock[]>;
  /** Requiere rol con permiso para ver costos; la RLS lo garantiza en Supabase. */
  costo(codigos: string[]): Promise<Costo[]>;
  /** Solo si el proveedor lo soporta: habilita "Refrescar desde ERP". */
  crearPresupuesto?(borrador: BorradorErp): Promise<{ numero: string }>;
  leerPresupuesto?(numero: string): Promise<PresupuestoErp>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "ProviderError";
  }
}
