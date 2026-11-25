import "server-only";
import { z } from "zod";
import { renderBusinessInfo } from "../prompt";
import { formatCuit, isValidCuit } from "../qualification";
import { registerRequestLines } from "../requests";
import { defineTool } from "./registry";

// Tools del bot. Importar este módulo las registra.

defineTool({
  key: "guardar_datos_cliente",
  label: "Guardar datos del cliente",
  description: "Guarda el nombre, tipo de cliente, razón social o CUIT cuando el cliente los dice.",
  hint: "guardar_datos_cliente: cuando el cliente diga su nombre, tipo, razón social o CUIT.",
  input: z.object({
    nombre: z.string().min(1).max(120).optional(),
    tipo_cliente: z.enum(["consumidor_final", "empresa", "electricista"]).optional(),
    razon_social: z.string().max(200).optional(),
    cuit: z.string().max(20).optional(),
  }),
  async execute(ctx, input) {
    const patch: Record<string, unknown> = {};
    if (input.nombre) patch.nombre = input.nombre.trim();
    if (input.tipo_cliente) patch.tipo_cliente = input.tipo_cliente;
    if (input.razon_social) patch.razon_social = input.razon_social.trim();
    if (input.cuit) {
      if (!isValidCuit(input.cuit)) return "El CUIT no es válido; pedile que lo revise (es opcional).";
      patch.cuit = formatCuit(input.cuit);
    }
    if (!Object.keys(patch).length) return "Nada para guardar.";
    await ctx.admin.from("contacts").update(patch).eq("id", ctx.contactId);
    return `Guardado: ${Object.keys(patch).join(", ")}.`;
  },
});

defineTool({
  key: "registrar_renglones_pedido",
  label: "Registrar renglones del pedido",
  description: "Registra ítems pedidos por el cliente (tal cual los dijo) en su pedido de cotización. No elijas productos ni des precios.",
  hint: "registrar_renglones_pedido: si el cliente pide productos que no quedaron registrados.",
  input: z.object({
    renglones: z
      .array(z.object({ texto_cliente: z.string().min(1), cantidad: z.number().positive().nullable(), unidad: z.string().nullable(), notas: z.string().nullable() }))
      .min(1),
  }),
  async execute(ctx, input) {
    const r = await registerRequestLines(ctx.admin, {
      workspaceId: ctx.workspaceId,
      contactId: ctx.contactId,
      conversationId: ctx.conversationId,
      batchId: ctx.batchId,
      lines: input.renglones,
      textoOriginal: "",
    });
    return r.added ? `Registrados ${r.added} renglones en el pedido.` : "Esos renglones ya estaban registrados.";
  },
});

defineTool({
  key: "consultar_estado_pedido",
  label: "Consultar estado del pedido",
  description: "Devuelve el estado del pedido/presupuesto del cliente (sin montos).",
  hint: "consultar_estado_pedido: si pregunta por su presupuesto. Nunca menciones montos.",
  input: z.object({}),
  async execute(ctx) {
    const { data } = await ctx.admin
      .from("quote_requests")
      .select("estado, recibido_at, quotes(numero, estado)")
      .eq("contact_id", ctx.contactId)
      .order("recibido_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data) return "El cliente no tiene pedidos registrados.";
    const q = (Array.isArray(data.quotes) ? data.quotes[0] : data.quotes) as { numero: number; estado: string } | null;
    const map: Record<string, string> = {
      pendiente_cotizar: "recibido, se está preparando el presupuesto",
      en_cotizacion: "se está preparando el presupuesto",
      cotizado: "el presupuesto está en revisión final",
      descartado: "el pedido fue cerrado",
    };
    if (q && ["enviado", "en_negociacion", "aceptado"].includes(q.estado)) return `El presupuesto #${q.numero} ya fue enviado por este chat.`;
    if (q?.estado === "aprobado") return `El presupuesto #${q.numero} está aprobado y se envía en instantes.`;
    return `Estado: ${map[data.estado] ?? data.estado}${q ? ` (presupuesto #${q.numero})` : ""}.`;
  },
});

defineTool({
  key: "buscar_info_negocio",
  label: "Información del negocio",
  description: "Consulta la información del negocio (horarios, dirección, envíos, formas de pago, FAQs).",
  hint: "buscar_info_negocio: para horarios, dirección, envíos, formas de pago y preguntas frecuentes.",
  input: z.object({ tema: z.string().max(100).optional() }),
  async execute(ctx) {
    const { data } = await ctx.admin.from("business_info").select("data").eq("workspace_id", ctx.workspaceId).maybeSingle();
    return renderBusinessInfo((data?.data ?? {}) as Record<string, unknown>);
  },
});

defineTool({
  key: "etiquetar_conversacion",
  label: "Etiquetar conversación",
  description: "Agrega etiquetas a la conversación para el equipo (p.ej. 'urgente', 'obra', 'mayorista').",
  hint: "etiquetar_conversacion: para marcar urgencia o temas relevantes.",
  input: z.object({ etiquetas: z.array(z.string().min(1).max(30)).min(1).max(5) }),
  async execute(ctx, input) {
    const { data } = await ctx.admin.from("conversations").select("tags").eq("id", ctx.conversationId).single();
    const tags = [...new Set([...(data?.tags ?? []), ...input.etiquetas.map((t) => t.toLowerCase())])];
    await ctx.admin.from("conversations").update({ tags }).eq("id", ctx.conversationId);
    return `Etiquetas: ${tags.join(", ")}`;
  },
});

defineTool({
  key: "nota_interna",
  label: "Nota interna",
  description: "Deja una nota interna para el equipo (el cliente no la ve).",
  hint: "nota_interna: para dejar contexto útil al equipo.",
  input: z.object({ texto: z.string().min(3).max(1000) }),
  async execute(ctx, input) {
    await ctx.admin.from("messages").insert({
      workspace_id: ctx.workspaceId,
      conversation_id: ctx.conversationId,
      kind: "note",
      direction: "internal",
      source: "bot",
      type: "note",
      text: input.texto,
    });
    return "Nota guardada.";
  },
});

defineTool({
  key: "transferir_a_humano",
  label: "Transferir a humano",
  core: true,
  description: "Deriva la conversación a una persona del equipo (reclamo, negociación, consulta técnica, pide hablar con alguien, o no sabés responder).",
  hint: "transferir_a_humano: ante reclamos, negociación, consultas técnicas o si no sabés responder.",
  input: z.object({ motivo: z.string().min(3).max(300) }),
  async execute(ctx, input) {
    ctx.effects.handoff = { reason: input.motivo };
    return "Derivado. Avisale al cliente que en breve lo atiende una persona.";
  },
});

defineTool({
  key: "enviar_botones_tipo_cliente",
  label: "Botones de tipo de cliente",
  description: "Envía al cliente los botones para elegir tipo de cliente (Consumidor final · Empresa · Electricista).",
  hint: "enviar_botones_tipo_cliente: si hay que volver a preguntar el tipo de cliente.",
  input: z.object({}),
  async execute(ctx) {
    ctx.effects.sendTipoButtons = true;
    return "Los botones se envían después de tu mensaje.";
  },
});
