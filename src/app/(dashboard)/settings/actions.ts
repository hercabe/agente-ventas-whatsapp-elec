"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { saveIntegration } from "@/lib/integrations/store";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type SettingsState = { ok: boolean; message: string } | undefined;
const fail = (e: unknown): SettingsState => ({ ok: false, message: e instanceof ForbiddenError || e instanceof Error ? e.message : "Error inesperado" });
const lines = (v: FormDataEntryValue | null) => String(v ?? "").split("\n").map((s) => s.trim()).filter(Boolean);

// --- Información del negocio (BRIEF §12) -------------------------------------
export async function saveBusinessInfo(_: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const m = await requireRole(["admin"]);
    const faqs = lines(fd.get("faqs")).map((l) => {
      const [p, ...r] = l.split("|");
      return { p: p.trim(), r: r.join("|").trim() };
    }).filter((f) => f.p && f.r);
    const data = {
      nombre: String(fd.get("nombre") ?? "").trim(),
      rubro: String(fd.get("rubro") ?? "").trim(),
      horarios: String(fd.get("horarios") ?? "").trim(),
      direccion: String(fd.get("direccion") ?? "").trim(),
      zona_envio: String(fd.get("zona_envio") ?? "").trim(),
      costo_envio_texto: String(fd.get("costo_envio_texto") ?? "").trim(),
      retiro_envio: String(fd.get("retiro_envio") ?? "").trim(),
      formas_pago: lines(fd.get("formas_pago")),
      marcas: lines(fd.get("marcas")),
      politicas: String(fd.get("politicas") ?? "").trim(),
      tono: String(fd.get("tono") ?? "").trim(),
      puede_prometer: String(fd.get("puede_prometer") ?? "").trim(),
      no_puede_prometer: String(fd.get("no_puede_prometer") ?? "").trim(),
      faqs,
    };
    const supabase = await createClient();
    const { error } = await supabase.from("business_info").update({ data, updated_by: m.id, updated_at: new Date().toISOString() }).eq("workspace_id", m.workspaceId);
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, message: "Información del negocio guardada." };
  } catch (e) {
    return fail(e);
  }
}

// --- Listas de precios, IVA y redondeo (BRIEF §7) ------------------------------
export async function savePricing(_: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    for (let orden = 1; orden <= 8; orden++) {
      const markup = Number(String(fd.get(`markup_${orden}`) ?? "").replace(",", "."));
      if (!Number.isFinite(markup) || markup < 0) throw new Error(`Markup inválido en Lista ${orden}`);
      const { error } = await supabase
        .from("price_lists")
        .update({ markup_pct: markup, nombre: String(fd.get(`nombre_${orden}`) || `Lista ${orden}`), aviso_sin_margen: markup === 0, activa: fd.get(`activa_${orden}`) === "on" })
        .eq("workspace_id", m.workspaceId)
        .eq("orden", orden);
      if (error) throw new Error(error.message);
    }
    const settings = z
      .object({
        iva_pct: z.coerce.number().min(0).max(50),
        validez_dias: z.coerce.number().int().min(1).max(90),
        costo_desactualizado_dias: z.coerce.number().int().min(1).max(365),
        redondeo_modo: z.enum(["none", "unidad", "decena", "centena"]),
        redondeo_aplicar: z.enum(["unitario", "total"]),
        redondeo_direccion: z.enum(["cercano", "arriba"]),
        condiciones_default: z.string().max(1000),
      })
      .parse(Object.fromEntries(fd));
    const { error } = await supabase
      .from("pricing_settings")
      .update({
        iva_pct: settings.iva_pct,
        validez_dias: settings.validez_dias,
        costo_desactualizado_dias: settings.costo_desactualizado_dias,
        redondeo: { modo: settings.redondeo_modo, aplicar: settings.redondeo_aplicar, direccion: settings.redondeo_direccion },
        condiciones_default: settings.condiciones_default || null,
      })
      .eq("workspace_id", m.workspaceId);
    if (error) throw new Error(error.message);
    await audit(createAdminClient(), { workspaceId: m.workspaceId, actorId: m.id, action: "pricing.updated", entity: "pricing_settings" });
    refresh();
    return { ok: true, message: "Listas y configuración de precios guardadas." };
  } catch (e) {
    return fail(e);
  }
}

// --- IA y buffer --------------------------------------------------------------
export async function saveAgentSettings(_: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const m = await requireRole(["admin"]);
    const s = z
      .object({
        buffer_delay_s: z.coerce.number().min(3).max(120),
        buffer_media_delay_s: z.coerce.number().min(3).max(180),
        buffer_max_wait_s: z.coerce.number().min(10).max(600),
        model_conversation: z.string().min(3),
        model_analysis: z.string().min(3),
        model_vision: z.string().min(3),
        model_transcription: z.string().min(3),
        model_cotizador: z.string().default(""),
        fallbacks: z.string(),
        handoff_message: z.string().min(5).max(500),
        max_tool_steps: z.coerce.number().int().min(1).max(8),
      })
      .parse(Object.fromEntries(fd));
    const supabase = await createClient();
    const { error } = await supabase
      .from("agent_settings")
      .update({
        buffer_delay_ms: Math.round(s.buffer_delay_s * 1000),
        buffer_media_delay_ms: Math.round(s.buffer_media_delay_s * 1000),
        buffer_max_wait_ms: Math.round(s.buffer_max_wait_s * 1000),
        models: {
          conversation: s.model_conversation.trim(),
          analysis: s.model_analysis.trim(),
          vision: s.model_vision.trim(),
          transcription: s.model_transcription.trim(),
          ...(s.model_cotizador.trim() ? { cotizador: s.model_cotizador.trim() } : {}),
          fallbacks: s.fallbacks.split(",").map((x) => x.trim()).filter(Boolean),
        },
        handoff_message: s.handoff_message,
        auto_pause_on_phone_reply: fd.get("auto_pause_on_phone_reply") === "on",
        max_tool_steps: s.max_tool_steps,
      })
      .eq("workspace_id", m.workspaceId);
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, message: "Configuración de IA guardada." };
  } catch (e) {
    return fail(e);
  }
}

// --- Prompts: borrador → publicar (con historial) ------------------------------
export async function savePromptDraft(_: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const m = await requireRole(["admin"]);
    const promptId = String(fd.get("promptId"));
    const content = String(fd.get("content") ?? "").trim();
    if (content.length < 3) return { ok: false, message: "El prompt está vacío." };
    const supabase = await createClient();
    const { data: last } = await supabase.from("prompt_versions").select("version").eq("prompt_id", promptId).order("version", { ascending: false }).limit(1).maybeSingle();
    const { data: v, error } = await supabase
      .from("prompt_versions")
      .insert({ workspace_id: m.workspaceId, prompt_id: promptId, version: (last?.version ?? 0) + 1, content, status: "draft", created_by: m.id })
      .select("id, version")
      .single();
    if (error) throw new Error(error.message);
    if (fd.get("publish") === "1") {
      const { error: pErr } = await supabase.rpc("publish_prompt_version", { p_version_id: v.id });
      if (pErr) throw new Error(pErr.message);
      await audit(createAdminClient(), { workspaceId: m.workspaceId, actorId: m.id, action: "prompt.published", entity: "prompt_version", entityId: v.id });
    }
    refresh();
    return { ok: true, message: fd.get("publish") === "1" ? `Versión ${v.version} publicada.` : `Borrador v${v.version} guardado.` };
  } catch (e) {
    return fail(e);
  }
}

export async function publishPromptVersion(_: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const { error } = await supabase.rpc("publish_prompt_version", { p_version_id: String(fd.get("versionId")) });
    if (error) throw new Error(error.message);
    await audit(createAdminClient(), { workspaceId: m.workspaceId, actorId: m.id, action: "prompt.published", entity: "prompt_version", entityId: String(fd.get("versionId")) });
    refresh();
    return { ok: true, message: "Versión publicada." };
  } catch (e) {
    return fail(e);
  }
}

// --- Tools activables -----------------------------------------------------------
export async function toggleTool(_: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const { error } = await supabase
      .from("agent_tools")
      .upsert({ workspace_id: m.workspaceId, tool_key: String(fd.get("tool")), enabled: fd.get("enabled") === "1" }, { onConflict: "workspace_id,tool_key" });
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, message: "Herramienta actualizada." };
  } catch (e) {
    return fail(e);
  }
}

// --- Integraciones (tokens cifrados) -------------------------------------------
export async function saveOpenRouterKey(_: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const m = await requireRole(["admin"]);
    const key = String(fd.get("apiKey") ?? "").trim();
    if (!key.startsWith("sk-or-")) return { ok: false, message: "La API key de OpenRouter empieza con sk-or-." };
    const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { ok: false, message: `OpenRouter rechazó la key (HTTP ${res.status}).` };
    const info = (await res.json()) as { data?: { label?: string; limit_remaining?: number | null } };
    const admin = createAdminClient();
    await saveIntegration(admin, { workspaceId: m.workspaceId, provider: "openrouter", secret: key, meta: { label: info.data?.label ?? null, last4: key.slice(-4) }, userId: m.id });
    await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: "integration.connected", entity: "openrouter" });
    refresh();
    return { ok: true, message: "OpenRouter conectado." };
  } catch (e) {
    return fail(e);
  }
}

// --- Números de WhatsApp: nombre corto para identificarlos en el inbox ---------
const aliasSchema = z.object({ channelId: z.uuid(), alias: z.string().trim().max(40) });
export async function saveChannelAlias(_: SettingsState, fd: FormData): Promise<SettingsState> {
  try {
    const m = await requireRole(["admin"]);
    const parsed = aliasSchema.safeParse({ channelId: fd.get("channelId"), alias: fd.get("alias") ?? "" });
    if (!parsed.success) return { ok: false, message: "El nombre puede tener hasta 40 caracteres." };
    const { channelId, alias } = parsed.data;
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("whatsapp_channels")
      .update({ alias: alias || null })
      .eq("id", channelId)
      .eq("workspace_id", m.workspaceId)
      .select("phone_e164")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { ok: false, message: "Número no encontrado." };
    await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: "channel.alias_updated", entity: "whatsapp_channel", entityId: channelId, data: { alias: alias || null } });
    refresh();
    return { ok: true, message: alias ? `Guardado: ${data.phone_e164} se va a ver como "${alias}".` : "Nombre borrado." };
  } catch (e) {
    return fail(e);
  }
}
