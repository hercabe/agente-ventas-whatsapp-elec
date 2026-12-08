"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { checkBotOutput } from "@/lib/agent/guardrails";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { anexarKits, loadRequestCtx } from "@/lib/cotizador/context";
import { buscarOpciones, chatTurn, generarPropuesta, llmEnv } from "@/lib/cotizador/engine";
import { applyOps, type Op } from "@/lib/cotizador/model/ops";
import type { ChatMsg, Opcion, Propuesta } from "@/lib/cotizador/model/types";
import { CatalogoCotizador } from "@/lib/cotizador/context";
import { guardarBorrador } from "@/lib/cotizador/save";
import { IntegrationNotConnectedError } from "@/lib/integrations/store";
import { OpenRouterError } from "@/lib/openrouter/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type SessionState = { id: string; propuesta: Propuesta; chat: ChatMsg[]; costoIaUsd: number };
export type Result<T> = { ok: true; data: T } | { ok: false; message: string };

const COTIZADORES = ["admin", "vendedor"] as const;
const uuid = z.uuid();

function fail(e: unknown): { ok: false; message: string } {
  if (e instanceof ForbiddenError) return { ok: false, message: e.message };
  if (e instanceof IntegrationNotConnectedError) return { ok: false, message: "La IA no está conectada: cargá la API key de OpenRouter en Configuración → Integraciones." };
  if (e instanceof OpenRouterError) return { ok: false, message: `La IA no respondió bien (${e.message}). Probá de nuevo en un momento.` };
  return { ok: false, message: e instanceof Error ? e.message : "Error inesperado" };
}

const now = () => new Date().toISOString();

async function loadSession(sessionId: string) {
  const m = await requireRole([...COTIZADORES]);
  const client = await createClient();
  const { data: s, error } = await client
    .from("cotizador_sessions")
    .select("id, workspace_id, quote_request_id, estado, propuesta, chat, costo_ia_usd")
    .eq("id", uuid.parse(sessionId))
    .eq("workspace_id", m.workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!s) throw new Error("Sesión de cotización no encontrada");
  if (s.estado !== "abierta") throw new Error("Esta cotización ya se guardó. Volvé a abrir el pedido para empezar una nueva revisión.");
  return { m, client, s: s as { id: string; workspace_id: string; quote_request_id: string; propuesta: Propuesta; chat: ChatMsg[]; costo_ia_usd: number } };
}

/** Arranca (o rehace) la cotización: toma el pedido, la IA arma la propuesta y se guarda la sesión. */
export async function generarAction(requestId: string, rehacer = false): Promise<Result<SessionState>> {
  try {
    const m = await requireRole([...COTIZADORES]);
    const client = await createClient();
    const id = uuid.parse(requestId);
    const { error: takeErr } = await client.rpc("take_quote_request", { p_request_id: id });
    if (takeErr) throw new Error(takeErr.message);

    const { data: existing } = await client.from("cotizador_sessions").select("id, propuesta, chat, costo_ia_usd").eq("quote_request_id", id).eq("estado", "abierta").maybeSingle();
    if (existing && !rehacer) return { ok: true, data: { id: existing.id, propuesta: existing.propuesta as Propuesta, chat: existing.chat as ChatMsg[], costoIaUsd: Number(existing.costo_ia_usd) } };

    const ctx = await loadRequestCtx(client, m.workspaceId, id);
    const env = await llmEnv(createAdminClient(), m.workspaceId);
    const gen = await generarPropuesta(env, client, ctx);
    let propuesta = gen.propuesta;
    let cost = gen.cost;
    const chat: ChatMsg[] = [
      {
        role: "assistant",
        at: now(),
        text: `Armé la propuesta con ${propuesta.renglones.length} renglones. En cada uno te muestro todas las opciones equivalentes de tu stock (de distintas marcas), ordenadas por stock y precio (la más barata primero); la marcada es mi recomendación. Elegí la lista de precios y el IVA a la derecha. Pedime cambios acá abajo.`,
      },
    ];
    // Re-cotización: aplicar las indicaciones de quien pidió cambios.
    if (ctx.request.indicaciones_cambio) {
      const msg = `Aplicá estas indicaciones de quien revisó el presupuesto: ${ctx.request.indicaciones_cambio}`;
      const t = await chatTurn(env, client, ctx, propuesta, chat, msg);
      propuesta = t.propuesta;
      cost += t.cost;
      chat.push({ role: "user", at: now(), text: msg }, { role: "assistant", at: now(), text: t.respuesta, cambios: t.cambios });
    }
    propuesta = await anexarKits(client, m.workspaceId, propuesta);

    const row = { propuesta, chat, costo_ia_usd: Number(existing?.costo_ia_usd ?? 0) + cost };
    const q = existing
      ? client.from("cotizador_sessions").update(row).eq("id", existing.id).select("id").single()
      : client.from("cotizador_sessions").insert({ ...row, workspace_id: m.workspaceId, quote_request_id: id }).select("id").single();
    const { data: saved, error } = await q;
    if (error) throw new Error(error.message);
    return { ok: true, data: { id: saved.id, propuesta, chat, costoIaUsd: row.costo_ia_usd } };
  } catch (e) {
    return fail(e);
  }
}

/** Cambios hechos con clics en la tabla (mismas operaciones que usa el chat). */
export async function opsAction(sessionId: string, ops: Op[]): Promise<Result<{ propuesta: Propuesta; errores: string[] }>> {
  try {
    const { m, client, s } = await loadSession(sessionId);
    // Las opciones agregadas a mano (y los adicionales) se recargan del catálogo:
    // stock y costo reales, no los del navegador.
    const nuevos = ops.flatMap((o) => (o.op === "agregar_opcion" || o.op === "agregar_adicional" ? [o.opcion.codigo] : []));
    const reales = new Map((await new CatalogoCotizador(client, m.workspaceId).opciones(nuevos, "manual")).map((o) => [o.codigo, o]));
    const safe = ops.flatMap((o): Op[] => {
      if (o.op === "agregar_renglon") return [];
      if (o.op === "agregar_adicional") {
        const real = reales.get(o.opcion.codigo);
        const kit = o.kit_id === null ? null : uuid.safeParse(o.kit_id).success ? o.kit_id : null;
        return real ? [{ ...o, kit_id: kit, opcion: { ...real, origen: kit ? "kit" : "manual" } }] : [];
      }
      if (o.op !== "agregar_opcion") return [o];
      const real = reales.get(o.opcion.codigo);
      return real ? [{ ...o, opcion: real }] : [];
    });
    const res = applyOps(s.propuesta, safe);
    // Elegir/agregar/descartar opciones cambia qué kits aplican.
    const propuesta = safe.some((o) => ["elegir", "agregar_opcion", "descartar_opcion", "agregar_adicional", "quitar_adicional", "quitar", "restaurar"].includes(o.op))
      ? await anexarKits(client, m.workspaceId, res.propuesta)
      : res.propuesta;
    const { error } = await client.from("cotizador_sessions").update({ propuesta }).eq("id", s.id);
    if (error) throw new Error(error.message);
    return { ok: true, data: { propuesta, errores: res.errores } };
  } catch (e) {
    return fail(e);
  }
}

export async function buscarAction(texto: string): Promise<Result<Opcion[]>> {
  try {
    const m = await requireRole([...COTIZADORES]);
    const q = z.string().trim().min(2).max(120).parse(texto);
    return { ok: true, data: await buscarOpciones(await createClient(), m.workspaceId, q) };
  } catch (e) {
    return fail(e);
  }
}

export async function chatAction(sessionId: string, mensaje: string): Promise<Result<SessionState & { reglaPropuesta: string | null }>> {
  try {
    const { m, client, s } = await loadSession(sessionId);
    const text = z.string().trim().min(1).max(2000).parse(mensaje);
    const ctx = await loadRequestCtx(client, m.workspaceId, s.quote_request_id);
    const env = await llmEnv(createAdminClient(), m.workspaceId);
    const t = await chatTurn(env, client, ctx, s.propuesta, s.chat, text);
    const propuesta = await anexarKits(client, m.workspaceId, t.propuesta);
    let regla: string | null = null;
    if (t.reglaPropuesta) {
      const { error } = await client.rpc("propose_rule", { p_workspace: m.workspaceId, p_regla: t.reglaPropuesta, p_categoria: null });
      if (!error) regla = t.reglaPropuesta;
    }
    const chat: ChatMsg[] = [
      ...s.chat,
      { role: "user", at: now(), text },
      { role: "assistant", at: now(), text: t.respuesta + (regla ? `\n\n📌 Propuse la regla "${regla}": queda pendiente hasta que un admin la acepte en Aprendizaje técnico → Reglas del rubro.` : ""), cambios: t.cambios },
    ];
    const costo = Number(s.costo_ia_usd) + t.cost;
    const { error } = await client.from("cotizador_sessions").update({ propuesta, chat, costo_ia_usd: costo }).eq("id", s.id);
    if (error) throw new Error(error.message);
    return { ok: true, data: { id: s.id, propuesta, chat, costoIaUsd: costo, reglaPropuesta: regla } };
  } catch (e) {
    return fail(e);
  }
}

const configSchema = z.object({
  priceListId: z.uuid().nullable(),
  ivaModo: z.enum(["mas_iva", "iva_incluido"]).nullable(),
  condiciones: z.string().max(1000).nullable(),
  notas: z.string().max(2000).nullable(),
});
export type CotizadorConfig = z.infer<typeof configSchema>;

export async function configAction(sessionId: string, config: CotizadorConfig): Promise<Result<null>> {
  try {
    const { client, s } = await loadSession(sessionId);
    const c = configSchema.parse(config);
    const { error } = await client
      .from("cotizador_sessions")
      .update({ price_list_id: c.priceListId, iva_modo: c.ivaModo, condiciones: c.condiciones?.trim() || null, notas: c.notas?.trim() || null })
      .eq("id", s.id);
    if (error) throw new Error(error.message);
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

export async function guardarAction(sessionId: string, config: CotizadorConfig): Promise<Result<{ quoteId: string; numero: number; revision: number; advertencias: string[] }>> {
  try {
    const { m, client, s } = await loadSession(sessionId);
    const c = configSchema.parse(config);
    if (!c.priceListId) throw new Error("Elegí la lista de precios.");
    if (!c.ivaModo) throw new Error("Elegí si el presupuesto va + IVA o con IVA incluido.");
    const r = await guardarBorrador(client, {
      workspaceId: m.workspaceId,
      requestId: s.quote_request_id,
      propuesta: s.propuesta,
      choice: { priceListId: c.priceListId, ivaModo: c.ivaModo },
      condiciones: c.condiciones?.trim() || null,
      notas: c.notas?.trim() || null,
    });
    await client
      .from("cotizador_sessions")
      .update({ estado: "guardada", quote_id: r.quoteId, price_list_id: c.priceListId, iva_modo: c.ivaModo, condiciones: c.condiciones, notas: c.notas })
      .eq("id", s.id);
    refresh();
    return { ok: true, data: { quoteId: r.quoteId, numero: r.numero, revision: r.revision, advertencias: r.advertencias } };
  } catch (e) {
    return fail(e);
  }
}

/** Pregunta al cliente por WhatsApp (la envía el bot). Sin precios, montos, costos ni stock. */
export async function aclaracionAction(requestId: string, pregunta: string): Promise<Result<null>> {
  try {
    await requireRole([...COTIZADORES]);
    const text = z.string().trim().min(5).max(1000).parse(pregunta);
    const check = checkBotOutput(text);
    if (!check.ok) {
      return { ok: false, message: `No se puede enviar al cliente (contiene ${check.violations.map((v) => `"${v.match}"`).join(", ")}). Reformulala sin precios, montos, costos ni stock.` };
    }
    const client = await createClient();
    const { error } = await client.rpc("request_clarification", { p_request_id: uuid.parse(requestId), p_pregunta: text });
    if (error) throw new Error(error.message);
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
