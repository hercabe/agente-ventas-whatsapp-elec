// StockCostProvider sobre las tablas de Supabase (v1, prueba).
// Recibe el cliente ya autenticado: con el JWT del usuario (MCP / dashboard) la
// RLS decide quién ve costos. Sin métodos de presupuesto → el dashboard oculta
// "Refrescar desde ERP".
import type { SupabaseClient } from "@supabase/supabase-js";
import { ProviderError, type Costo, type Producto, type Stock, type StockCostProvider } from "./types";

type ProductRow = {
  id: string;
  codigo: string;
  descripcion: string;
  marca: string | null;
  categoria: string | null;
  unidad: string;
  multiplo: number | string;
  stock?: number | string;
  stock_actualizado_at?: string | null;
  activo: boolean;
  score?: number;
};

const toProducto = (r: ProductRow): Producto => ({
  id: r.id,
  codigo: r.codigo,
  descripcion: r.descripcion,
  marca: r.marca,
  categoria: r.categoria,
  unidad: r.unidad,
  multiplo: Number(r.multiplo),
  activo: r.activo,
  ...(r.score !== undefined ? { score: Math.round(Number(r.score) * 1000) / 1000 } : {}),
});

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

export class SupabaseStockProvider implements StockCostProvider {
  readonly nombre = "supabase";

  constructor(
    private readonly client: SupabaseClient,
    private readonly workspaceId: string,
  ) {}

  async buscar(texto: string, opciones: { limit?: number; incluirInactivos?: boolean } = {}): Promise<Producto[]> {
    const { data, error } = await this.client.rpc("search_products", {
      p_workspace: this.workspaceId,
      p_q: texto,
      p_limit: opciones.limit ?? 15,
      p_solo_activos: !opciones.incluirInactivos,
    });
    if (error) throw new ProviderError(`search_products: ${error.message}`, error);
    return (data as ProductRow[]).map(toProducto);
  }

  async porCodigos(codigos: string[]): Promise<Producto[]> {
    const list = uniq(codigos);
    if (!list.length) return [];
    const { data, error } = await this.client
      .from("products")
      .select("id, codigo, descripcion, marca, categoria, unidad, multiplo, activo")
      .eq("workspace_id", this.workspaceId)
      .in("codigo", list);
    if (error) throw new ProviderError(`products: ${error.message}`, error);
    return (data as ProductRow[]).map(toProducto);
  }

  async stock(codigos: string[]): Promise<Stock[]> {
    const list = uniq(codigos);
    if (!list.length) return [];
    const { data, error } = await this.client
      .from("products")
      .select("codigo, stock, stock_actualizado_at")
      .eq("workspace_id", this.workspaceId)
      .in("codigo", list);
    if (error) throw new ProviderError(`stock: ${error.message}`, error);
    return (data as ProductRow[]).map((r) => ({
      codigo: r.codigo,
      disponible: Number(r.stock ?? 0),
      actualizadoAt: r.stock_actualizado_at ?? null,
    }));
  }

  async costo(codigos: string[]): Promise<Costo[]> {
    const list = uniq(codigos);
    if (!list.length) return [];
    const { data, error } = await this.client
      .from("products")
      .select("codigo, product_costs!inner(costo, costo_actualizado_at)")
      .eq("workspace_id", this.workspaceId)
      .in("codigo", list);
    if (error) throw new ProviderError(`costo: ${error.message}`, error);
    type Row = { codigo: string; product_costs: { costo: number | string; costo_actualizado_at: string } | { costo: number | string; costo_actualizado_at: string }[] };
    return (data as Row[]).flatMap((r) => {
      const c = Array.isArray(r.product_costs) ? r.product_costs[0] : r.product_costs;
      return c ? [{ codigo: r.codigo, costo: Number(c.costo), actualizadoAt: c.costo_actualizado_at }] : [];
    });
  }
}
