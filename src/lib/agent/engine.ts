import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chat, parseJsonContent, type ChatMessage } from "@/lib/openrouter/client";
import { recordRun } from "@/lib/openrouter/usage";
import { getIntegration, IntegrationNotConnectedError } from "@/lib/integrations/store";
import { sendMessage } from "@/lib/whatsapp/send";
import { combineBatchText, lastInteractiveId, type BatchMessage } from "@/lib/buffer/logic";
import { ANALYSIS_SCHEMA, ANALYSIS_SYSTEM_PROMPT, type BatchAnalysis } from "./analysis";
import { checkBotOutput, SAFE_FALLBACK_MESSAGE } from "./guardrails";
import { decideHandoff } from "./handoff";
import { buildContactCard, buildSystemPrompt } from "./prompt";
import { formatCuit, isValidCuit, nextStep, parseTipoReply, qualificationInstruction, TIPO_BUTTONS, TIPO_QUESTION, type OnboardingStep, type TipoCliente } from "./qualification";
import { notify, registerRequestLines } from "./requests";
import { botMayReply, transition, type ConvStatus } from "./state";
import { getEnabledTools, runTool, toToolDefs, type AgentCtx } from "./tools/registry";
import "./tools";

// =============================================================================
// Motor del bot: procesa un LOTE (buffer) de mensajes de una conversación.
//  1. compuerta determinística (IA apagada / humano → no responde)
//  2. análisis estructurado (intención, datos, renglones)        → message_batches.analysis
//  3. derivación determinística (reclamo, negociación, técnica…) → handoff
//  4. calificación inicial (nombre → botones de tipo → empresa)
//  5. registro del pedido (quote_requests) + aviso al equipo
//  6. respuesta con tools activables (OpenRouter)
//  7. guardrail de salida (sin precios) → regenera / texto seguro / handoff
// =============================================================================

type Models = { conversation: string; analysis: string; vision: string; transcription: string; fallbacks: string[] };

export type AgentRunResult = { outcome: string; reply?: string; analysis?: BatchAnalysis };

export async function runAgentForBatch(
  admin: SupabaseClient,
  b: { workspaceId: string; conversationId: string; messageIds: string[]; dryRun?: boolean },
): Promise<AgentRunResult> {
  const { data: conv } = await admin
    .from("conversations")
    .select("id, status, ai_enabled, contact_id, contacts(id, nombre, tipo_cliente, razon_social, cuit, profile_name, onboarding_step)")
    .eq("id", b.conversationId)
    .single();
  if (!conv) return { outcome: "conversation_missing" };
  const contact = (Array.isArray(conv.contacts) ? conv.contacts[0] : conv.contacts) as {
    id: string;
    nombre: string | null;
    tipo_cliente: TipoCliente | null;
    razon_social: string | null;
    cuit: string | null;
    profile_name: string | null;
    onboarding_step: OnboardingStep;
  };

  const { data: msgs } = await admin
    .from("messages")
    .select("id, type, text, media_text, media, interactive, created_at")
    .in("id", b.messageIds);
  const batchMessages = (msgs ?? []) as BatchMessage[];
  const combined = combineBatchText(batchMessages);

  const { data: batch } = await admin
    .from("message_batches")
    .insert({ workspace_id: b.workspaceId, conversation_id: b.conversationId, message_ids: b.messageIds, combined_text: combined })
    .select("id")
    .single();
  const batchId = batch!.id as string;
  await admin.from("messages").update({ batch_id: batchId }).in("id", b.messageIds);
  await logEvent(admin, b.workspaceId, "buffer.batch", batchId, { mensajes: b.messageIds.length });

  let status = transition(conv.status as ConvStatus, { type: "inbound_batch" });
  const finish = async (outcome: string, extra: Partial<AgentRunResult> = {}) => {
    await admin.from("message_batches").update({ outcome }).eq("id", batchId);
    if (status !== conv.status) await admin.from("conversations").update({ status }).eq("id", b.conversationId);
    return { outcome, ...extra };
  };

  // Configuración + key de OpenRouter.
  const { data: settings } = await admin.from("agent_settings").select("models, handoff_message, max_tool_steps").eq("workspace_id", b.workspaceId).single();
  const models = settings!.models as Models;
  let apiKey: string;
  try {
    apiKey = (await getIntegration(admin, b.workspaceId, "openrouter")).secret;
  } catch (e) {
    if (e instanceof IntegrationNotConnectedError) {
      await notify(admin, b.workspaceId, "conversacion.sin_ia", "Mensaje nuevo sin IA configurada (conectá OpenRouter)", b.conversationId);
      return finish("no_openrouter");
    }
    throw e;
  }

  // Contexto reciente (para el análisis y la respuesta).
  const history = await recentHistory(admin, b.conversationId, b.messageIds);
  const pedido = await openRequestSummary(admin, contact.id);

  // ---- 2. Análisis -----------------------------------------------------------
  let analysis: BatchAnalysis;
  try {
    const r = await chat(apiKey, {
      model: models.analysis,
      fallbacks: models.fallbacks,
      temperature: 0,
      messages: [
        { role: "system", content: ANALYSIS_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Contexto del cliente:\n${buildContactCard(contact, pedido)}\n\nConversación reciente:\n${history}\n\nLOTE NUEVO:\n${combined}`,
        },
      ],
      response_format: { type: "json_schema", json_schema: { name: "analisis_lote", strict: true, schema: ANALYSIS_SCHEMA as unknown as Record<string, unknown> } },
    });
    analysis = parseJsonContent<BatchAnalysis>(r.message.content);
    await recordRun(admin, { workspaceId: b.workspaceId, conversationId: b.conversationId, batchId, kind: "analysis", result: r, outcome: analysis.intent });
  } catch (e) {
    await recordRun(admin, { workspaceId: b.workspaceId, conversationId: b.conversationId, batchId, kind: "analysis", model: models.analysis, error: (e as Error).message, outcome: "error" });
    await notify(admin, b.workspaceId, "conversacion.error_ia", "La IA no pudo procesar un mensaje: revisá la conversación", b.conversationId);
    return finish("analysis_error");
  }
  await admin.from("message_batches").update({ analysis }).eq("id", batchId);

  // Datos del cliente detectados (no hace falta que el bot esté activo).
  const tipoReply = parseTipoReply({ interactiveId: lastInteractiveId(batchMessages), text: contact.tipo_cliente ? null : combined });
  const patch: Record<string, unknown> = {};
  if (!contact.nombre && analysis.nombre_detectado) patch.nombre = analysis.nombre_detectado;
  if (!contact.tipo_cliente && (tipoReply ?? analysis.tipo_detectado)) patch.tipo_cliente = tipoReply ?? analysis.tipo_detectado;
  if (!contact.razon_social && analysis.razon_social_detectada) patch.razon_social = analysis.razon_social_detectada;
  if (!contact.cuit && analysis.cuit_detectado && isValidCuit(analysis.cuit_detectado)) patch.cuit = formatCuit(analysis.cuit_detectado);
  Object.assign(contact, patch);
  const empresaPreguntada = contact.onboarding_step === "needs_empresa" && contact.tipo_cliente === "empresa";
  const step = nextStep({ ...contact, empresa_preguntada: empresaPreguntada });
  if (Object.keys(patch).length || step !== contact.onboarding_step) {
    await admin.from("contacts").update({ ...patch, onboarding_step: step }).eq("id", contact.id);
  }

  // ---- 5. Pedido (también con IA apagada: se suman renglones al pedido abierto) ----
  const isPedido = ["pedido", "agregado_pedido"].includes(analysis.intent) || analysis.intents_secundarias.some((i) => i === "pedido" || i === "agregado_pedido");
  let registered: Awaited<ReturnType<typeof registerRequestLines>> | null = null;
  if (isPedido && analysis.renglones.length) {
    const adjuntos = batchMessages
      .filter((m) => m.media && (m.media as { storage_path?: string }).storage_path)
      .map((m) => ({ storage_path: (m.media as { storage_path: string }).storage_path, mime: m.media?.mime ?? null, filename: m.media?.filename ?? null, media_text: m.media_text }));
    registered = await registerRequestLines(admin, {
      workspaceId: b.workspaceId,
      contactId: contact.id,
      conversationId: b.conversationId,
      batchId,
      lines: analysis.renglones,
      textoOriginal: combined,
      adjuntos,
    });
    await logEvent(admin, b.workspaceId, registered.created ? "pedido.registrado" : "pedido.agregado", registered.requestId, { renglones: registered.added });
    status = transition(status, { type: "request_registered" });
  }

  // ---- 1. Compuerta ------------------------------------------------------------
  if (!botMayReply(status, conv.ai_enabled)) {
    if (["humano_activo", "handoff_pendiente"].includes(status)) {
      await notify(admin, b.workspaceId, "conversacion.mensaje", `Nuevo mensaje en conversación atendida por humano`, b.conversationId);
    }
    return finish("gated", { analysis });
  }

  // ---- 3. Derivación -----------------------------------------------------------
  const { count: guardrailBlocks } = await admin
    .from("agent_runs")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", b.conversationId)
    .gt("guardrail_blocks", 0)
    .gte("created_at", new Date(Date.now() - 24 * 3_600_000).toISOString());
  const h = decideHandoff(analysis, {
    quoteSentAndOpen: pedido?.quote_estado ? ["enviado", "en_negociacion"].includes(pedido.quote_estado) : false,
    guardrailBlocks: guardrailBlocks ?? 0,
  });
  if (h.handoff) {
    status = await doHandoff(admin, b, h.reason, settings!.handoff_message as string, batchId);
    return finish("handoff", { analysis });
  }

  // ---- 6. Respuesta con tools ----------------------------------------------------
  const tools = await getEnabledTools(admin, b.workspaceId, status);
  const prompts = await publishedPrompts(admin, b.workspaceId, step === "complete" ? (isPedido ? "pedido" : "general") : "onboarding");
  const { data: biz } = await admin.from("business_info").select("data").eq("workspace_id", b.workspaceId).single();
  const system = buildSystemPrompt({
    global: prompts.global,
    task: prompts.task,
    business: (biz?.data ?? {}) as Record<string, unknown>,
    contactCard: buildContactCard(contact, await openRequestSummary(admin, contact.id)),
    qualification: qualificationInstruction(step),
    toolHints: tools.map((t) => t.hint),
  });
  const situation = [
    registered?.created && "Acabamos de registrar su pedido: confirmale que lo recibimos y que le enviamos el presupuesto por este medio apenas esté listo.",
    registered && !registered.created && registered.added > 0 && "Sumamos lo nuevo a su pedido abierto: confirmáselo.",
    analysis.intent === "estado_pedido" && "Pregunta por su presupuesto: usá consultar_estado_pedido y respondé sin montos.",
    analysis.dudas.length > 0 && `Dudas detectadas (no las resuelvas inventando): ${analysis.dudas.join("; ")}`,
  ].filter(Boolean);

  const ctx: AgentCtx = {
    admin,
    workspaceId: b.workspaceId,
    conversationId: b.conversationId,
    contactId: contact.id,
    batchId,
    status,
    effects: {},
    log: async (tool, input, output, ok, ms) => {
      await admin.from("tool_call_logs").insert({ workspace_id: b.workspaceId, source: "bot", tool, input: input ?? {}, output_summary: output.slice(0, 500), ok, ms, ref_id: batchId });
    },
  };

  const messages: ChatMessage[] = [
    { role: "system", content: system },
    { role: "user", content: `Conversación reciente:\n${history}\n\nMensajes nuevos del cliente:\n${combined}${situation.length ? `\n\n[Sistema] ${situation.join(" ")}` : ""}` },
  ];

  let reply: string | null = null;
  let blocks = 0;
  try {
    reply = await replyLoop(apiKey, models, messages, tools, ctx, settings!.max_tool_steps as number, admin, b, batchId);
    for (let attempt = 0; reply && attempt < 2; attempt++) {
      const g = checkBotOutput(reply);
      if (g.ok) break;
      blocks++;
      await logEvent(admin, b.workspaceId, "guardrail.blocked", batchId, { violations: g.violations, text: reply }, "warn");
      if (attempt === 0) {
        messages.push({ role: "assistant", content: reply });
        messages.push({ role: "user", content: `[Sistema] Tu respuesta fue bloqueada (${g.violations.map((v) => v.rule).join(", ")}). Reescribila SIN precios, montos, porcentajes, costos, listas ni stock.` });
        reply = await replyLoop(apiKey, models, messages, tools, ctx, 1, admin, b, batchId);
      } else {
        reply = SAFE_FALLBACK_MESSAGE;
      }
    }
  } catch (e) {
    await recordRun(admin, { workspaceId: b.workspaceId, conversationId: b.conversationId, batchId, kind: "reply", model: models.conversation, error: (e as Error).message, outcome: "error" });
    await notify(admin, b.workspaceId, "conversacion.error_ia", "La IA no pudo responder: revisá la conversación", b.conversationId);
    return finish("reply_error", { analysis });
  }
  if (blocks) await admin.from("agent_runs").update({ guardrail_blocks: blocks }).eq("batch_id", batchId).eq("kind", "reply");

  if (ctx.effects.handoff) {
    status = await doHandoff(admin, b, ctx.effects.handoff.reason, reply || (settings!.handoff_message as string), batchId);
    return finish("handoff_tool", { analysis, reply: reply ?? undefined });
  }

  // ---- 7. Envío (sendMessage aplica ventana + guardrail otra vez) -----------------
  if (reply?.trim() && !b.dryRun) {
    await sendMessage(admin, { conversationId: b.conversationId, origin: "bot", content: { type: "text", body: reply.trim() }, idempotencyKey: `batch:${batchId}:reply` });
  }
  const askTipo = step === "needs_tipo" || ctx.effects.sendTipoButtons;
  if (askTipo && !b.dryRun) {
    await sendMessage(admin, {
      conversationId: b.conversationId,
      origin: "bot",
      content: { type: "buttons", body: TIPO_QUESTION, buttons: TIPO_BUTTONS },
      idempotencyKey: `batch:${batchId}:tipo`,
    });
  }
  status = transition(status, { type: "bot_replied", expectsAnswer: step !== "complete" });
  return finish("replied", { analysis, reply: reply ?? undefined });
}

async function replyLoop(
  apiKey: string,
  models: Models,
  messages: ChatMessage[],
  tools: Awaited<ReturnType<typeof getEnabledTools>>,
  ctx: AgentCtx,
  maxSteps: number,
  admin: SupabaseClient,
  b: { workspaceId: string; conversationId: string },
  batchId: string,
): Promise<string | null> {
  const defs = toToolDefs(tools);
  for (let step = 0; step < maxSteps; step++) {
    const r = await chat(apiKey, {
      model: models.conversation,
      fallbacks: models.fallbacks,
      temperature: 0.3,
      max_tokens: 400,
      messages,
      ...(defs.length ? { tools: defs, tool_choice: "auto" as const } : {}),
    });
    await recordRun(admin, { workspaceId: b.workspaceId, conversationId: b.conversationId, batchId, kind: "reply", result: r, outcome: r.message.tool_calls?.length ? "tool_calls" : "text" });
    const calls = r.message.tool_calls ?? [];
    if (!calls.length) return r.message.content;
    messages.push({ role: "assistant", content: r.message.content, tool_calls: calls });
    for (const call of calls) {
      const out = await runTool(ctx, tools, call.function.name, call.function.arguments);
      messages.push({ role: "tool", tool_call_id: call.id, content: out });
    }
  }
  // Agotó los pasos: pedir respuesta final sin tools.
  const r = await chat(apiKey, { model: models.conversation, fallbacks: models.fallbacks, temperature: 0.3, max_tokens: 400, messages, tool_choice: "none", tools: toToolDefs(tools) });
  await recordRun(admin, { workspaceId: b.workspaceId, conversationId: b.conversationId, batchId, kind: "reply", result: r, outcome: "text" });
  return r.message.content;
}

async function doHandoff(
  admin: SupabaseClient,
  b: { workspaceId: string; conversationId: string; dryRun?: boolean },
  reason: string,
  message: string,
  batchId: string,
): Promise<ConvStatus> {
  await admin.from("conversations").update({ status: "handoff_pendiente", ai_enabled: false, handoff_reason: reason }).eq("id", b.conversationId);
  await admin.from("messages").insert({
    workspace_id: b.workspaceId,
    conversation_id: b.conversationId,
    kind: "event",
    direction: "internal",
    source: "system",
    type: "event",
    text: `Derivado a humano: ${reason}`,
  });
  await notify(admin, b.workspaceId, "conversacion.handoff", `Derivación a humano: ${reason}`, b.conversationId);
  await logEvent(admin, b.workspaceId, "conversation.handoff", b.conversationId, { reason });
  if (!b.dryRun && checkBotOutput(message).ok) {
    await sendMessage(admin, { conversationId: b.conversationId, origin: "bot", content: { type: "text", body: message }, idempotencyKey: `batch:${batchId}:handoff` });
  }
  return "handoff_pendiente";
}

async function recentHistory(admin: SupabaseClient, conversationId: string, exclude: string[]): Promise<string> {
  const { data } = await admin
    .from("messages")
    .select("id, direction, source, kind, type, text, media_text, created_at")
    .eq("conversation_id", conversationId)
    .eq("kind", "message")
    .order("created_at", { ascending: false })
    .limit(20);
  const who: Record<string, string> = { customer: "Cliente", bot: "Bot", human_dashboard: "Equipo", human_phone: "Equipo", system: "Sistema" };
  return (data ?? [])
    .filter((m) => !exclude.includes(m.id))
    .reverse()
    .map((m) => `${who[m.source] ?? m.source}: ${(m.text ?? m.media_text ?? `[${m.type}]`).slice(0, 500)}`)
    .join("\n") || "(sin mensajes previos)";
}

async function openRequestSummary(admin: SupabaseClient, contactId: string) {
  const { data } = await admin
    .from("quote_requests")
    .select("estado, quotes(numero, estado)")
    .eq("contact_id", contactId)
    .in("estado", ["pendiente_cotizar", "en_cotizacion", "cotizado"])
    .order("recibido_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const q = (Array.isArray(data.quotes) ? data.quotes[0] : data.quotes) as { numero: number; estado: string } | null;
  return { estado: data.estado as string, numero: q?.numero ?? null, quote_estado: q?.estado ?? null };
}

async function publishedPrompts(admin: SupabaseClient, workspaceId: string, task: "onboarding" | "pedido" | "general") {
  const { data } = await admin
    .from("prompt_versions")
    .select("content, prompts!inner(key)")
    .eq("workspace_id", workspaceId)
    .eq("status", "published");
  const byKey = new Map((data ?? []).map((r) => [((Array.isArray(r.prompts) ? r.prompts[0] : r.prompts) as { key: string }).key, r.content as string]));
  return { global: byKey.get("global") ?? null, task: byKey.get(task) ?? null };
}

async function logEvent(admin: SupabaseClient, workspaceId: string, type: string, entityId: string, data: unknown, level: "info" | "warn" = "info") {
  await admin.from("events").insert({ workspace_id: workspaceId, type, entity: type.split(".")[0], entity_id: entityId, level, data });
}
