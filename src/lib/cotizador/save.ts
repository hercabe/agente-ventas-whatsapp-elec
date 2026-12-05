import "server-only";
// Guardado del cotizador web: mismo camino que la mesa de Claude Code.
//  * Precios recalculados en el servidor con costos actuales (priceDraft → calcularPresupuesto).
//  * RPC save_quote_draft con el JWT del usuario: queda "listo para aprobar"; aprobar es aparte.
//  * Aprendizaje: alternativas entre marcas confirmadas/descartadas (register_alternatives).
//    La memoria texto→producto se aprende al APROBAR (apply_learning compara propuesto vs elegido).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Redondeo } from "@/lib/pricing";
import { priceDraft, type DraftItemInput } from "@/lib/quotes/price-draft";
import { SupabaseStockProvider } from "@/lib/stock/supabase-provider";
import { lineasCotizables, pendientes } from "./model/ops";
import { cotizable } from "./model/rank";
import type { OrigenOpcion, Propuesta } from "./model/types";

export type PricingChoice = { priceListId: string; ivaModo: "mas_iva" | "iva_incluido" };

export async function pricingContext(client: SupabaseClient, workspaceId: string, choice: PricingChoice) {
  const [{ data: pl, error }, { data: ps }] = await Promise.all([
    client.from("price_lists").select("id, nombre, markup_pct, aviso_sin_margen, activa").eq("workspace_id", workspaceId).eq("id", choice.priceListId).maybeSingle(),
    client.from("pricing_settings").select("iva_pct, redondeo, validez_dias").eq("workspace_id", workspaceId).maybeSingle(),
  ]);
  if (error) throw new Error(error.message);
  if (!pl || !pl.activa) throw new Error("Lista de precios inexistente o inactiva");
  return {
    validezDias: Number(ps?.validez_dias ?? 7),
    ctx: {
      markupPct: Number(pl.markup_pct),
      listaNombre: pl.nombre as string,
      avisoSinMargen: Boolean(pl.aviso_sin_margen),
      ivaModo: choice.ivaModo,
      ivaPct: Number(ps?.iva_pct ?? 21),
      redondeo: (ps?.redondeo as Redondeo | undefined) ?? undefined,
    },
  };
}

const ORIGEN_ITEM: Record<OrigenOpcion, DraftItemInput["origen"]> = {
  aprendido: "equivalencia",
  alternativa: "equivalencia",
  anterior: "busqueda",
  busqueda: "busqueda",
  manual: "manual",
};

export function draftItems(p: Propuesta): DraftItemInput[] {
  return lineasCotizables(p).map((r) => {
    const o = r.opciones.find((x) => x.codigo === r.elegido)!;
    return {
      codigo: r.elegido!,
      cantidad: r.cantidad,
      renglon_id: r.id,
      renglon_cliente: r.texto_cliente,
      ...(r.recomendado && r.recomendado !== r.elegido ? { propuesto_codigo: r.recomendado } : {}),
      confianza: r.confianza,
      origen: ORIGEN_ITEM[o.origen],
      ...(r.dudas ? { dudas: r.dudas } : {}),
    };
  });
}

export async function guardarBorrador(
  client: SupabaseClient,
  args: { workspaceId: string; requestId: string; propuesta: Propuesta; choice: PricingChoice; condiciones: string | null; notas: string | null },
) {
  const faltan = pendientes(args.propuesta);
  if (faltan.length) throw new Error(`Falta elegir producto: ${faltan.join("; ")}. Elegí uno o quitá el renglón.`);
  const items = draftItems(args.propuesta);
  if (!items.length) throw new Error("No hay ítems para cotizar");

  const { ctx, validezDias } = await pricingContext(client, args.workspaceId, args.choice);
  const provider = new SupabaseStockProvider(client, args.workspaceId);
  const codigos = [...new Set(items.flatMap((i) => [i.codigo, i.propuesto_codigo].filter((x): x is string => Boolean(x))))];
  const [productos, costos, stock] = await Promise.all([provider.porCodigos(codigos), provider.costo(codigos), provider.stock(codigos)]);
  const priced = priceDraft(items, { productos, costos, stock }, ctx);

  const { data, error } = await client.rpc("save_quote_draft", {
    p_request_id: args.requestId,
    p_items: priced.rpcItems,
    p_price_list_id: args.choice.priceListId,
    p_iva_modo: args.choice.ivaModo,
    p_totales: { neto: priced.neto, iva: priced.iva, total: priced.total },
    p_validez_dias: validezDias,
    p_condiciones: args.condiciones,
    p_notas: args.notas,
  });
  if (error) throw new Error(error.message);
  const row = (data as { quote_id: string; numero: number; revision: number }[])[0];

  // Aprendizaje entre marcas: lo que quedó a la vista como opción = equivalente confirmado.
  const learn = lineasCotizables(args.propuesta).flatMap((r) => {
    const base = r.opciones.find((o) => o.codigo === r.elegido);
    if (!base) return [];
    const confirmados = r.opciones.filter((o) => o.codigo !== r.elegido && cotizable(o)).map((o) => o.product_id);
    if (!confirmados.length && !r.descartados.length) return [];
    return [{ base: base.product_id, confirmados, descartados: r.descartados }];
  });
  const learnErrors: string[] = [];
  for (const l of learn) {
    const { error: e } = await client.rpc("register_alternatives", { p_workspace: args.workspaceId, p_base: l.base, p_confirmados: l.confirmados, p_descartados: l.descartados });
    if (e) learnErrors.push(e.message);
  }

  return { quoteId: row.quote_id, numero: row.numero, revision: row.revision, total: priced.total, margenPct: priced.margen_pct, advertencias: priced.advertencias, learnErrors };
}
