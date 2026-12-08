import "server-only";
// Datos para el cotizador web. Todo se lee con el cliente del USUARIO (JWT): la RLS
// decide qué ve (costos solo admin/vendedor) y queda atribuido. Sin secret key.
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseStockProvider } from "@/lib/stock/supabase-provider";
import { normalizeCustomerText } from "@/lib/text/normalize";
import { sugerirKits, type KitDef } from "./model/kits";
import type { Opcion, OrigenOpcion, Propuesta } from "./model/types";

export type RenglonPedido = { id: string; texto_cliente: string; cantidad: number | null; unidad: string | null; notas: string | null };

export type RequestCtx = {
  workspaceId: string;
  request: {
    id: string;
    estado: string;
    renglones: RenglonPedido[];
    texto_original: string | null;
    adjuntos_texto: string[];
    indicaciones_cambio: string | null;
    contact_id: string;
    recibido_at: string;
  };
  contacto: { id: string; nombre: string | null; razon_social: string | null; tipo_cliente: string | null } | null;
  /** Revisión vigente si es una re-cotización. */
  anterior: { numero: number; items: { renglon_id: string | null; codigo: string | null; cantidad: number; es_alternativa: boolean }[] } | null;
  historial: { numero: number; price_list_name: string | null; iva_modo: string | null; total: number | null; created_at: string }[];
  reglas: string[];
  marcas: string[];
};

const one = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));

export async function loadRequestCtx(client: SupabaseClient, workspaceId: string, requestId: string): Promise<RequestCtx> {
  const { data: r, error } = await client
    .from("quote_requests")
    .select("id, estado, renglones, adjuntos, texto_original, indicaciones_cambio, recibido_at, contact_id, contacts(id, nombre, razon_social, tipo_cliente)")
    .eq("id", requestId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!r) throw new Error("Pedido no encontrado");

  const [{ data: actual }, { data: historial }, { data: reglas }, { data: bi }] = await Promise.all([
    client
      .from("quotes")
      .select("numero, quote_items(renglon_id, codigo, cantidad, es_alternativa, orden)")
      .eq("quote_request_id", requestId)
      .maybeSingle(),
    client
      .from("quotes")
      .select("numero, price_list_name, iva_modo, total, created_at")
      .eq("contact_id", r.contact_id)
      .neq("quote_request_id", requestId)
      .order("created_at", { ascending: false })
      .limit(5),
    client.from("pricing_knowledge").select("regla, categoria").eq("workspace_id", workspaceId).eq("estado", "vigente").order("categoria", { nullsFirst: true }),
    client.from("business_info").select("data").eq("workspace_id", workspaceId).maybeSingle(),
  ]);

  type Adj = { media_text?: string; filename?: string; mime?: string };
  const renglones = ((r.renglones as Partial<RenglonPedido>[]) ?? []).map((x, i) => ({
    id: String(x.id ?? `r${i + 1}`),
    texto_cliente: String(x.texto_cliente ?? "").trim(),
    cantidad: typeof x.cantidad === "number" ? x.cantidad : null,
    unidad: x.unidad ?? null,
    notas: x.notas ?? null,
  }));
  const items = ((actual?.quote_items as { renglon_id: string | null; codigo: string | null; cantidad: number; es_alternativa: boolean; orden: number }[] | undefined) ?? [])
    .sort((a, b) => a.orden - b.orden)
    .map(({ renglon_id, codigo, cantidad, es_alternativa }) => ({ renglon_id, codigo, cantidad: Number(cantidad), es_alternativa }));

  return {
    workspaceId,
    request: {
      id: r.id,
      estado: r.estado,
      renglones,
      texto_original: r.texto_original,
      adjuntos_texto: ((r.adjuntos as Adj[]) ?? []).map((a) => a.media_text?.trim() ?? "").filter(Boolean),
      indicaciones_cambio: r.indicaciones_cambio,
      contact_id: r.contact_id,
      recibido_at: r.recibido_at,
    },
    contacto: one(r.contacts as RequestCtx["contacto"] | RequestCtx["contacto"][]),
    anterior: actual ? { numero: actual.numero, items } : null,
    historial: (historial ?? []).map((h) => ({ ...h, total: h.total === null ? null : Number(h.total) })),
    reglas: (reglas ?? []).map((x) => (x.categoria ? `[${x.categoria}] ${x.regla}` : x.regla)),
    marcas: (((bi?.data as { marcas?: string[] } | null)?.marcas) ?? []).filter(Boolean),
  };
}

// ---------------------------------------------------------------------------
// Opciones (candidatos) para un renglón: memoria aprendida + alternativas
// confirmadas entre marcas + búsqueda en el catálogo, con stock y costo.
// ---------------------------------------------------------------------------
const ORIGEN_RANK: Record<OrigenOpcion, number> = { aprendido: 0, anterior: 1, alternativa: 2, manual: 3, kit: 4, busqueda: 5 };

type Cand = { product_id: string; codigo: string; origen: OrigenOpcion; aprendido: number };

export class CatalogoCotizador {
  private readonly provider: SupabaseStockProvider;
  private costoViejoDias: number | null = null;

  constructor(
    private readonly client: SupabaseClient,
    private readonly workspaceId: string,
  ) {
    this.provider = new SupabaseStockProvider(client, workspaceId);
  }

  /** Candidatos para un renglón (máx. `limite`), sin decidir equivalencia técnica (eso lo hace la IA). */
  async candidatos(args: { texto: string; busquedas: string[]; contactId: string | null; codigosPrevios?: string[]; limite?: number }): Promise<Opcion[]> {
    const limite = args.limite ?? 18;
    const cands = new Map<string, Cand>();
    const add = (c: Cand) => {
      const prev = cands.get(c.codigo);
      if (!prev || ORIGEN_RANK[c.origen] < ORIGEN_RANK[prev.origen]) cands.set(c.codigo, { ...c, aprendido: Math.max(c.aprendido, prev?.aprendido ?? 0) });
      else if (c.aprendido > prev.aprendido) prev.aprendido = c.aprendido;
    };

    // 1. Memoria de equivalencias (texto del cliente → producto).
    const { data: eq } = await this.client.rpc("search_equivalences", {
      p_workspace: this.workspaceId,
      p_texto: normalizeCustomerText(args.texto),
      p_contact_id: args.contactId,
      p_limit: 12,
    });
    for (const e of (eq ?? []) as { product_id: string; codigo: string; confirmaciones: number; correcciones: number }[]) {
      const score = Number(e.confirmaciones) - Number(e.correcciones);
      if (score > 0) add({ product_id: e.product_id, codigo: e.codigo, origen: "aprendido", aprendido: score });
    }
    // 2. Lo que se cotizó en la revisión anterior.
    if (args.codigosPrevios?.length) {
      for (const p of await this.provider.porCodigos(args.codigosPrevios)) add({ product_id: p.id, codigo: p.codigo, origen: "anterior", aprendido: 0 });
    }
    // 3. Alternativas entre marcas ya confirmadas (y descartes, que se excluyen).
    const bases = [...cands.values()].map((c) => c.product_id);
    const descartados = new Set<string>();
    if (bases.length) {
      const list = bases.join(",");
      const { data: alts } = await this.client
        .from("product_alternatives")
        .select("product_a, product_b, confirmaciones, descartes")
        .eq("workspace_id", this.workspaceId)
        .or(`product_a.in.(${list}),product_b.in.(${list})`);
      const otros: string[] = [];
      for (const a of alts ?? []) {
        const other = bases.includes(a.product_a) ? a.product_b : a.product_a;
        if (a.descartes >= a.confirmaciones) descartados.add(other);
        else otros.push(other);
      }
      if (otros.length) {
        const { data: ps } = await this.client.from("products").select("id, codigo").eq("workspace_id", this.workspaceId).in("id", otros);
        for (const p of ps ?? []) add({ product_id: p.id, codigo: p.codigo, origen: "alternativa", aprendido: 0 });
      }
    }
    // 4. Búsqueda en el catálogo con las variantes que armó la IA.
    const queries = [...new Set([...args.busquedas, args.texto].map((q) => q.trim()).filter(Boolean))].slice(0, 4);
    const found = await Promise.all(queries.map((q) => this.provider.buscar(q, { limit: 10 }).catch(() => [])));
    for (const list of found) for (const p of list) add({ product_id: p.id, codigo: p.codigo, origen: "busqueda", aprendido: 0 });

    const elegidos = [...cands.values()]
      .filter((c) => !descartados.has(c.product_id) || c.origen === "aprendido")
      .sort((a, b) => ORIGEN_RANK[a.origen] - ORIGEN_RANK[b.origen])
      .slice(0, limite);
    const opciones = await this.opciones(elegidos.map((c) => c.codigo));
    const byCode = new Map(elegidos.map((c) => [c.codigo, c]));
    return opciones.map((o) => ({ ...o, origen: byCode.get(o.codigo)?.origen ?? "busqueda", aprendido: byCode.get(o.codigo)?.aprendido ?? 0 }));
  }

  /** Arma opciones (producto + stock + costo) para una lista de códigos. */
  async opciones(codigos: string[], origen: OrigenOpcion = "busqueda"): Promise<Opcion[]> {
    if (!codigos.length) return [];
    const [productos, stock, costos, dias] = await Promise.all([
      this.provider.porCodigos(codigos),
      this.provider.stock(codigos),
      this.provider.costo(codigos),
      this.diasCostoViejo(),
    ]);
    const st = new Map(stock.map((s) => [s.codigo, s.disponible]));
    const co = new Map(costos.map((c) => [c.codigo, c]));
    const limite = Date.now() - dias * 86_400_000;
    const order = new Map(codigos.map((c, i) => [c, i]));
    return productos
      .sort((a, b) => (order.get(a.codigo) ?? 0) - (order.get(b.codigo) ?? 0))
      .map((p) => {
        const c = co.get(p.codigo);
        return {
          product_id: p.id,
          codigo: p.codigo,
          descripcion: p.descripcion,
          marca: p.marca,
          unidad: p.unidad,
          stock: st.get(p.codigo) ?? 0,
          costo: c ? c.costo : null,
          costo_desactualizado: c ? new Date(c.actualizadoAt).getTime() < limite : false,
          activo: p.activo,
          origen,
          aprendido: 0,
          nota: null,
        };
      });
  }

  /** Búsqueda libre (para el chat y el buscador manual de la tabla). */
  async buscar(texto: string, limite = 12): Promise<Opcion[]> {
    const ps = await this.provider.buscar(texto, { limit: limite });
    return this.opciones(ps.map((p) => p.codigo));
  }

  private async diasCostoViejo(): Promise<number> {
    if (this.costoViejoDias === null) {
      const { data } = await this.client.from("pricing_settings").select("costo_desactualizado_dias").eq("workspace_id", this.workspaceId).maybeSingle();
      this.costoViejoDias = Number(data?.costo_desactualizado_dias ?? 30);
    }
    return this.costoViejoDias;
  }
}

// ---------------------------------------------------------------------------
// Kits / combos: sugerencias de adicionales por renglón (Aprendizaje técnico → Kits).
// ---------------------------------------------------------------------------
type KitRow = {
  id: string;
  nombre: string;
  disparador_texto: string | null;
  disparador_product_id: string | null;
  product_kit_items: { product_id: string; cantidad: number | string; nota: string | null; orden: number; products: { codigo: string } | { codigo: string }[] | null }[];
};

export async function cargarKits(client: SupabaseClient, workspaceId: string): Promise<KitDef[]> {
  const { data, error } = await client
    .from("product_kits")
    .select("id, nombre, disparador_texto, disparador_product_id, product_kit_items(product_id, cantidad, nota, orden, products(codigo))")
    .eq("workspace_id", workspaceId)
    .eq("activo", true)
    .order("usos", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as KitRow[]).map((k) => ({
    id: k.id,
    nombre: k.nombre,
    disparador_texto: k.disparador_texto,
    disparador_product_id: k.disparador_product_id,
    items: [...k.product_kit_items]
      .sort((a, b) => a.orden - b.orden)
      .flatMap((it) => {
        const codigo = one(it.products)?.codigo;
        return codigo ? [{ product_id: it.product_id, codigo, cantidad: Number(it.cantidad), nota: it.nota }] : [];
      }),
  }));
}

/** Recalcula las sugerencias de kits de la propuesta con stock y costo actuales. */
export async function anexarKits(client: SupabaseClient, workspaceId: string, p: Propuesta): Promise<Propuesta> {
  const kits = await cargarKits(client, workspaceId);
  if (!kits.length) return p.renglones.some((r) => r.kits?.length) ? sugerirKits(p, [], new Map()) : p;
  const codigos = [...new Set(kits.flatMap((k) => k.items.map((i) => i.codigo)))];
  // Solo los productos de kits que aplican a algún renglón (evita leer todo el catálogo de kits).
  const preliminar = sugerirKits(p, kits, new Map(codigos.map((c) => [c, { codigo: c } as Opcion])));
  const usados = [...new Set(preliminar.renglones.flatMap((r) => (r.kits ?? []).map((k) => k.opcion.codigo)))];
  const opciones = await new CatalogoCotizador(client, workspaceId).opciones(usados, "kit");
  return sugerirKits(p, kits, new Map(opciones.map((o) => [o.codigo, o])));
}
