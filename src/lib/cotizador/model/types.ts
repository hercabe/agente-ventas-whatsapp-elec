// Estado de trabajo del cotizador web (se guarda en cotizador_sessions.propuesta).
// Módulo PURO: lo usan el servidor (motor con IA) y los componentes de cliente.

export type Confianza = "alta" | "media" | "baja";

/** De dónde salió una opción: ayuda al humano a confiar (o no) en ella. */
export type OrigenOpcion = "aprendido" | "alternativa" | "busqueda" | "anterior" | "manual" | "kit";

export type Opcion = {
  product_id: string;
  codigo: string;
  descripcion: string;
  marca: string | null;
  unidad: string;
  /** Stock disponible al momento de armar la propuesta. */
  stock: number;
  /** Costo unitario neto (interno). null = sin costo cargado: no se puede cotizar. */
  costo: number | null;
  costo_desactualizado: boolean;
  activo: boolean;
  origen: OrigenOpcion;
  /** Veces que el humano eligió este producto para un texto parecido (memoria de equivalencias). */
  aprendido: number;
  /** Por qué la IA la considera equivalente (o la advertencia técnica). */
  nota: string | null;
};

export type Renglon = {
  /** id del renglón del pedido (o generado si lo agregó el humano). */
  id: string;
  texto_cliente: string;
  cantidad: number;
  unidad: string | null;
  /** Interpretación técnica de la IA ("Interruptor termomagnético bipolar 20 A curva C"). */
  interpretacion: string | null;
  opciones: Opcion[];
  /** Código elegido (lo que se cotiza). null = todavía sin producto. */
  elegido: string | null;
  /** Código que recomendó el sistema al armar la propuesta (para aprender de los cambios). */
  recomendado: string | null;
  /** product_id descartados por el humano como "no equivalente". */
  descartados: string[];
  confianza: Confianza;
  dudas: string | null;
  quitado: boolean;
  /**
   * Precio unitario NETO (sin IVA) fijado a mano por el humano. Pisa la lista elegida
   * solo para este renglón. null/ausente = precio de la lista. Nunca lo pone la IA.
   */
  precio_manual?: number | null;
  /** Renglón agregado como adicional (kit/combo) de otro renglón: id del renglón base. */
  adicional_de?: string | null;
  /** Kit que originó el adicional (null = lo agregó el humano a mano → se aprende). */
  kit_id?: string | null;
  /** Sugerencias de kits/combos para este renglón (las calcula el servidor). */
  kits?: SugerenciaKit[];
};

/** Producto que un kit sugiere agregar cuando se pide el renglón base. */
export type SugerenciaKit = {
  kit_id: string;
  kit_nombre: string;
  /** Cantidad por cada unidad del renglón base. */
  cantidad_por_unidad: number;
  opcion: Opcion;
  nota: string | null;
};

export type Propuesta = {
  version: 1;
  renglones: Renglon[];
  generado_at: string;
  modelo: string | null;
};

export type ChatMsg = {
  role: "user" | "assistant";
  text: string;
  at: string;
  /** Cambios aplicados a la tabla por ese mensaje (para mostrarlos en el chat). */
  cambios?: string[];
};

export const emptyPropuesta = (): Propuesta => ({ version: 1, renglones: [], generado_at: new Date(0).toISOString(), modelo: null });
