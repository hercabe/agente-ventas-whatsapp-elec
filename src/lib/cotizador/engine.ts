import "server-only";
// Motor del cotizador web (OpenRouter). La IA:
//   1. interpreta el pedido (jerga del rubro → descripción técnica + búsquedas),
//   2. de los candidatos del catálogo, deja SOLO los técnicamente equivalentes (todas las marcas),
//   3. en el chat, traduce lo que pide el humano a operaciones sobre la tabla.
// Nunca calcula precios (los calcula pricing.ts) ni elige lista/IVA (los elige el humano).
// El orden/recomendación de opciones es determinístico (model/rank.ts): stock → aprendido → más barata.
import type { SupabaseClient } from "@supabase/supabase-js";
import { getIntegration } from "@/lib/integrations/store";
import { chat, parseJsonContent, type ChatMessage, type ChatResult, type ToolDef } from "@/lib/openrouter/client";
import { recordRun } from "@/lib/openrouter/usage";
import { CatalogoCotizador, type RequestCtx } from "./context";
import { applyOps, type Op } from "./model/ops";
import { rankOpciones, recomendar } from "./model/rank";
import type { ChatMsg, Confianza, Opcion, Propuesta, Renglon } from "./model/types";

export const DEFAULT_COTIZADOR_MODEL = "anthropic/claude-sonnet-5.5";

export type LlmEnv = { apiKey: string; model: string; fallbacks: string[]; workspaceId: string; admin: SupabaseClient };

export async function llmEnv(admin: SupabaseClient, workspaceId: string): Promise<LlmEnv> {
  const { data: s } = await admin.from("agent_settings").select("models").eq("workspace_id", workspaceId).maybeSingle();
  const models = (s?.models ?? {}) as { cotizador?: string; fallbacks?: string[] };
  const { secret } = await getIntegration(admin, workspaceId, "openrouter");
  return { apiKey: secret, model: models.cotizador || DEFAULT_COTIZADOR_MODEL, fallbacks: models.fallbacks ?? [], workspaceId, admin };
}

/**
 * Llama al LLM y deja registro de tokens/costo. Devuelve el costo en USD.
 * Sin `temperature`: los modelos Claude actuales no la aceptan y, con require_parameters,
 * OpenRouter responde "No endpoints found" (verificado contra la API).
 */
async function call(env: LlmEnv, req: Omit<Parameters<typeof chat>[1], "model" | "fallbacks">, outcome: string): Promise<{ r: ChatResult; cost: number }> {
  try {
    const r = await chat(env.apiKey, { model: env.model, fallbacks: env.fallbacks, timeoutMs: 90_000, ...req });
    await recordRun(env.admin, { workspaceId: env.workspaceId, kind: "cotizador", result: r, outcome });
    return { r, cost: Number(r.usage.cost ?? 0) };
  } catch (e) {
    await recordRun(env.admin, { workspaceId: env.workspaceId, kind: "cotizador", model: env.model, error: (e as Error).message, outcome: "error" });
    throw e;
  }
}

const RUBRO = `Criterio del rubro (materiales eléctricos, Argentina):
- "térmica"/"termo" = interruptor termomagnético; "disyuntor"/"diferencial" = interruptor diferencial; "cajita" = caja de embutir; "corrugado" = caño corrugado; "llave" = interruptor/tecla de punto.
- "2x20" = bipolar 20 A; "4x40 30mA" = diferencial tetrapolar 40 A 30 mA; curva B/C/D; secciones de cable en mm² (1,5 / 2,5 / 4 / 6…); colores de cable (celeste = neutro, verde-amarillo = tierra).
- Equivalente técnico = misma función y mismas especificaciones (amperaje, polos, curva, sensibilidad, sección, color, medida, tensión, IP…). La marca NO importa para la equivalencia: el negocio trabaja varias marcas y quiere ver todas las opciones.`;

function contextoCliente(ctx: RequestCtx): string {
  const c = ctx.contacto;
  return [
    `Cliente: ${c?.razon_social ?? c?.nombre ?? "sin nombre"} · tipo: ${c?.tipo_cliente ?? "sin definir"}`,
    ctx.reglas.length ? `Reglas del negocio vigentes:\n${ctx.reglas.map((r) => `- ${r}`).join("\n")}` : "Reglas del negocio: (ninguna cargada)",
    ctx.marcas.length ? `Marcas que trabaja el negocio: ${ctx.marcas.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// 1. Generar la propuesta inicial
// ---------------------------------------------------------------------------
const nullable = (t: string) => ({ type: [t, "null"] });

export const INTERPRET_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["renglones", "nuevos"],
  properties: {
    renglones: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "interpretacion", "busquedas", "cantidad", "unidad", "dudas"],
        properties: {
          id: { type: "string" },
          interpretacion: { type: "string", description: "Descripción técnica normalizada del producto pedido" },
          busquedas: { type: "array", items: { type: "string" }, description: "1 a 3 textos para buscar en el catálogo (sin marca salvo que el cliente la pida; probá sinónimos)" },
          cantidad: nullable("number"),
          unidad: nullable("string"),
          dudas: { ...nullable("string"), description: "Dato crítico que falta (no inventes)" },
        },
      },
    },
    nuevos: {
      type: "array",
      description: "Productos que aparecen SOLO en los adjuntos (foto/PDF/planilla) y no están en los renglones",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["texto_cliente", "interpretacion", "busquedas", "cantidad", "unidad", "dudas"],
        properties: {
          texto_cliente: { type: "string" },
          interpretacion: { type: "string" },
          busquedas: { type: "array", items: { type: "string" } },
          cantidad: nullable("number"),
          unidad: nullable("string"),
          dudas: nullable("string"),
        },
      },
    },
  },
} as const;

type Interpret = {
  renglones: { id: string; interpretacion: string; busquedas: string[]; cantidad: number | null; unidad: string | null; dudas: string | null }[];
  nuevos: { texto_cliente: string; interpretacion: string; busquedas: string[]; cantidad: number | null; unidad: string | null; dudas: string | null }[];
};

export const SELECT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["renglones"],
  properties: {
    renglones: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "opciones", "confianza", "cantidad", "dudas"],
        properties: {
          id: { type: "string" },
          opciones: {
            type: "array",
            description: "TODOS los candidatos técnicamente equivalentes a lo pedido (de cualquier marca). Vacío si ninguno sirve.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["codigo", "nota"],
              properties: { codigo: { type: "string" }, nota: { ...nullable("string"), description: "Diferencia técnica relevante o advertencia (corta)" } },
            },
          },
          confianza: { type: "string", enum: ["alta", "media", "baja"] },
          cantidad: { type: "number", description: "Cantidad en la unidad de venta del producto (convertí si hace falta, p. ej. metros → rollos)" },
          dudas: nullable("string"),
        },
      },
    },
  },
} as const;

type Select = { renglones: { id: string; opciones: { codigo: string; nota: string | null }[]; confianza: Confianza; cantidad: number; dudas: string | null }[] };

export async function generarPropuesta(env: LlmEnv, client: SupabaseClient, ctx: RequestCtx): Promise<{ propuesta: Propuesta; cost: number }> {
  let cost = 0;
  const catalogo = new CatalogoCotizador(client, ctx.workspaceId);
  const pedido = ctx.request.renglones.map((r) => `- id=${r.id} · "${r.texto_cliente}" · cantidad=${r.cantidad ?? "?"} ${r.unidad ?? ""}${r.notas ? ` · nota: ${r.notas}` : ""}`).join("\n");
  const adjuntos = ctx.request.adjuntos_texto.length ? `\n\nTexto extraído de adjuntos (audio/foto/PDF/planilla):\n${ctx.request.adjuntos_texto.join("\n---\n").slice(0, 8000)}` : "";

  // Paso 1: interpretación.
  const i1 = await call(
    env,
    {
      messages: [
        { role: "system", content: `Sos el cotizador experto de un negocio de materiales eléctricos. Interpretás pedidos de clientes.\n${RUBRO}\nDevolvé SOLO el JSON pedido. No elijas productos todavía.` },
        {
          role: "user",
          content: `${contextoCliente(ctx)}\n\nRenglones del pedido:\n${pedido || "(sin renglones: el pedido está en los adjuntos)"}${adjuntos}${ctx.request.texto_original ? `\n\nMensaje original del cliente:\n${ctx.request.texto_original.slice(0, 3000)}` : ""}`,
        },
      ],
      response_format: { type: "json_schema", json_schema: { name: "interpretacion_pedido", strict: true, schema: INTERPRET_SCHEMA as unknown as Record<string, unknown> } },
    },
    "interpretacion",
  );
  cost += i1.cost;
  const interp = parseJsonContent<Interpret>(i1.r.message.content);

  type Base = { id: string; texto_cliente: string; interpretacion: string; busquedas: string[]; cantidad: number; unidad: string | null; dudas: string | null };
  const byId = new Map(interp.renglones.map((x) => [x.id, x]));
  const bases: Base[] = [
    ...ctx.request.renglones.map((r) => {
      const x = byId.get(r.id);
      return {
        id: r.id,
        texto_cliente: r.texto_cliente,
        interpretacion: x?.interpretacion ?? r.texto_cliente,
        busquedas: x?.busquedas ?? [r.texto_cliente],
        cantidad: r.cantidad ?? x?.cantidad ?? 1,
        unidad: r.unidad ?? x?.unidad ?? null,
        dudas: x?.dudas ?? null,
      };
    }),
    ...interp.nuevos.map((n, k) => ({ id: `adj${k + 1}`, texto_cliente: n.texto_cliente, interpretacion: n.interpretacion, busquedas: n.busquedas, cantidad: n.cantidad ?? 1, unidad: n.unidad, dudas: n.dudas })),
  ];

  // Candidatos del catálogo (memoria + alternativas + búsqueda), en paralelo.
  const previos = new Map((ctx.anterior?.items ?? []).filter((x) => x.renglon_id && x.codigo && !x.es_alternativa).map((x) => [x.renglon_id!, x.codigo!]));
  const candidatos = await Promise.all(
    bases.map((b) => catalogo.candidatos({ texto: b.texto_cliente, busquedas: b.busquedas, contactId: ctx.request.contact_id, codigosPrevios: previos.get(b.id) ? [previos.get(b.id)!] : [] })),
  );

  // Paso 2: la IA deja solo los equivalentes técnicos.
  const listado = bases
    .map((b, k) => {
      const cs = candidatos[k];
      const rows = cs.map((o) => `    ${o.codigo} | ${o.descripcion} | marca: ${o.marca ?? "?"} | unidad: ${o.unidad}${o.aprendido ? ` | elegido antes ${o.aprendido}×` : ""}`).join("\n");
      return `Renglón id=${b.id}: "${b.texto_cliente}" → ${b.interpretacion} · cantidad pedida ${b.cantidad} ${b.unidad ?? ""}${b.dudas ? ` · duda: ${b.dudas}` : ""}\n  Candidatos:\n${rows || "    (ninguno)"}`;
    })
    .join("\n\n");
  const i2 = await call(
    env,
    {
      messages: [
        {
          role: "system",
          content: `Sos el cotizador experto de un negocio de materiales eléctricos.\n${RUBRO}\nPara cada renglón, de los candidatos listados, devolvé TODOS los que cumplen técnicamente lo pedido (pueden ser de distintas marcas: el humano elige). Excluí los que difieren en especificación (otro amperaje, otra sección, otro color pedido, otra cantidad de polos…). Usá solo códigos de la lista. Si ninguno sirve, opciones vacía y explicá en dudas. Lo "elegido antes" es memoria del negocio: si cumple, incluilo. No calcules precios. Devolvé SOLO el JSON.`,
        },
        { role: "user", content: `${contextoCliente(ctx)}\n\n${listado}` },
      ],
      response_format: { type: "json_schema", json_schema: { name: "opciones_por_renglon", strict: true, schema: SELECT_SCHEMA as unknown as Record<string, unknown> } },
    },
    "seleccion",
  );
  cost += i2.cost;
  const sel = parseJsonContent<Select>(i2.r.message.content);
  const selById = new Map(sel.renglones.map((x) => [x.id, x]));

  const renglones: Renglon[] = bases.map((b, k) => {
    const s = selById.get(b.id);
    const cands = new Map(candidatos[k].map((o) => [o.codigo, o]));
    const elegidas = (s?.opciones ?? []).flatMap((x) => {
      const o = cands.get(x.codigo);
      return o ? [{ ...o, nota: x.nota }] : [];
    });
    // Lo aprendido con varias confirmaciones no se pierde aunque la IA lo omita.
    for (const o of candidatos[k]) if (o.aprendido >= 2 && !elegidas.some((e) => e.codigo === o.codigo)) elegidas.push({ ...o, nota: "Elegido antes para este pedido" });
    const cantidad = s?.cantidad && s.cantidad > 0 ? s.cantidad : b.cantidad;
    const opciones = rankOpciones(elegidas, cantidad);
    const recomendado = recomendar(opciones, cantidad);
    const previo = previos.get(b.id);
    const elegido = previo && opciones.some((o) => o.codigo === previo && o.costo !== null) ? previo : recomendado;
    return {
      id: b.id,
      texto_cliente: b.texto_cliente,
      cantidad,
      unidad: b.unidad,
      interpretacion: b.interpretacion,
      opciones,
      elegido,
      recomendado,
      descartados: [],
      confianza: s?.confianza ?? "baja",
      dudas: s?.dudas ?? b.dudas,
      quitado: false,
    };
  });

  return { propuesta: { version: 1, renglones, generado_at: new Date().toISOString(), modelo: i2.r.model }, cost };
}

// ---------------------------------------------------------------------------
// 2. Chat: el humano pide cambios en palabras → operaciones sobre la tabla
// ---------------------------------------------------------------------------
const CHAT_TOOLS: ToolDef[] = [
  {
    type: "function",
    function: {
      name: "buscar_productos",
      description: "Busca productos en el catálogo/stock del negocio (texto libre o código; probá variantes con y sin marca). Devuelve código, descripción, marca, unidad, stock y costo.",
      parameters: { type: "object", additionalProperties: false, required: ["texto"], properties: { texto: { type: "string" } } },
    },
  },
  {
    type: "function",
    function: {
      name: "aplicar_cambios",
      description: "Aplica cambios a la tabla de la cotización y responde al humano. Llamala UNA vez al final (con operaciones vacías si solo respondés).",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["respuesta", "operaciones", "nuevos_renglones", "regla_propuesta"],
        properties: {
          respuesta: { type: "string", description: "Respuesta corta al humano (castellano rioplatense)" },
          operaciones: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["tipo", "renglon", "codigo", "cantidad", "texto"],
              properties: {
                tipo: { type: "string", enum: ["elegir", "agregar_opcion", "descartar_opcion", "cantidad", "quitar", "restaurar", "duda"] },
                renglon: { type: "integer", description: "Número de renglón (#) de la tabla" },
                codigo: { ...nullable("string"), description: "Código de producto (elegir / agregar_opcion / descartar_opcion)" },
                cantidad: nullable("number"),
                texto: { ...nullable("string"), description: "Texto de la duda (null = resuelta)" },
              },
            },
          },
          nuevos_renglones: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["texto_cliente", "cantidad", "codigos"],
              properties: { texto_cliente: { type: "string" }, cantidad: { type: "number" }, codigos: { type: "array", items: { type: "string" }, description: "Opciones equivalentes; la primera queda elegida" } },
            },
          },
          regla_propuesta: { ...nullable("string"), description: "Si el humano expresó una preferencia general (p. ej. 'en térmicas siempre Sica'), redactala como regla; queda pendiente de aprobación de un admin" },
        },
      },
    },
  },
];

function tabla(p: Propuesta): string {
  return p.renglones
    .map((r, i) => {
      const ops = r.opciones
        .map((o) => `${o.codigo === r.elegido ? "[ELEGIDO] " : ""}${o.codigo} ${o.marca ?? "?"} · ${o.descripcion} · stock ${o.stock} · costo ${o.costo ?? "s/c"}`)
        .join(" | ");
      const extra = `${r.adicional_de ? " (ADICIONAL de kit/combo)" : ""}${r.precio_manual != null ? " (precio fijado a mano por el humano: no lo cambies)" : ""}`;
      return `#${i + 1}${r.quitado ? " (QUITADO)" : ""}${extra} "${r.texto_cliente}" cant ${r.cantidad}${r.dudas ? ` · duda: ${r.dudas}` : ""}\n   opciones: ${ops || "(ninguna)"}`;
    })
    .join("\n");
}

export type ChatOutcome = { propuesta: Propuesta; respuesta: string; cambios: string[]; reglaPropuesta: string | null; cost: number };

export async function chatTurn(env: LlmEnv, client: SupabaseClient, ctx: RequestCtx, propuesta: Propuesta, historial: ChatMsg[], mensaje: string): Promise<ChatOutcome> {
  const catalogo = new CatalogoCotizador(client, ctx.workspaceId);
  let cost = 0;
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `Sos el asistente de cotización de un negocio de materiales eléctricos. Trabajás con un vendedor que decide; vos ejecutás sus pedidos sobre la tabla de la cotización.\n${RUBRO}
Reglas:
- Nunca calcules precios ni elijas lista de precios o IVA (eso lo hace el sistema y el vendedor).
- Para agregar un producto que no está entre las opciones, primero buscalo con buscar_productos y usá códigos reales.
- Criterio de recomendación del negocio: primero que haya stock, después la opción más barata. Podés comentar diferencias de stock/costo entre opciones.
- Terminá SIEMPRE llamando a aplicar_cambios (respuesta corta, operaciones concretas).
${contextoCliente(ctx)}`,
    },
    ...historial.slice(-12).map((m): ChatMessage => (m.role === "user" ? { role: "user", content: m.text } : { role: "assistant", content: m.text })),
    { role: "user", content: `Tabla actual de la cotización:\n${tabla(propuesta)}\n\nPedido del vendedor: ${mensaje}` },
  ];

  for (let step = 0; step < 6; step++) {
    const forceFinal = step === 5;
    const { r, cost: c } = await call(
      env,
      { max_tokens: 1500, messages, tools: CHAT_TOOLS, tool_choice: forceFinal ? { type: "function", function: { name: "aplicar_cambios" } } : "auto" },
      "chat",
    );
    cost += c;
    const calls = r.message.tool_calls ?? [];
    if (!calls.length) return { propuesta, respuesta: r.message.content ?? "", cambios: [], reglaPropuesta: null, cost };
    messages.push({ role: "assistant", content: r.message.content, tool_calls: calls });
    for (const tc of calls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}");
      } catch {
        messages.push({ role: "tool", tool_call_id: tc.id, content: "Error: argumentos inválidos (JSON)" });
        continue;
      }
      if (tc.function.name === "buscar_productos") {
        const found = await catalogo.buscar(String(args.texto ?? ""), 12).catch((e: Error) => e);
        const content =
          found instanceof Error
            ? `Error: ${found.message}`
            : JSON.stringify(found.map((o) => ({ codigo: o.codigo, descripcion: o.descripcion, marca: o.marca, unidad: o.unidad, stock: o.stock, costo: o.costo, activo: o.activo })));
        messages.push({ role: "tool", tool_call_id: tc.id, content });
        continue;
      }
      if (tc.function.name === "aplicar_cambios") {
        const out = await aplicarDesdeChat(catalogo, propuesta, args as unknown as AplicarArgs);
        return { ...out, cost };
      }
      messages.push({ role: "tool", tool_call_id: tc.id, content: `Error: tool desconocida ${tc.function.name}` });
    }
  }
  return { propuesta, respuesta: "No pude completar el pedido; probá reformularlo.", cambios: [], reglaPropuesta: null, cost };
}

type AplicarArgs = {
  respuesta: string;
  operaciones: { tipo: string; renglon: number; codigo: string | null; cantidad: number | null; texto: string | null }[];
  nuevos_renglones: { texto_cliente: string; cantidad: number; codigos: string[] }[];
  regla_propuesta: string | null;
};

async function aplicarDesdeChat(catalogo: CatalogoCotizador, propuesta: Propuesta, a: AplicarArgs): Promise<Omit<ChatOutcome, "cost">> {
  const idOf = (n: number) => propuesta.renglones[n - 1]?.id ?? `#${n}`;
  // Productos nuevos (fuera de las opciones actuales) → se cargan con stock y costo reales.
  const codigosNuevos = new Set<string>();
  for (const o of a.operaciones ?? []) {
    if ((o.tipo === "agregar_opcion" || o.tipo === "elegir") && o.codigo) {
      const r = propuesta.renglones[o.renglon - 1];
      if (r && !r.opciones.some((x) => x.codigo === o.codigo)) codigosNuevos.add(o.codigo);
    }
  }
  for (const n of a.nuevos_renglones ?? []) for (const c of n.codigos ?? []) codigosNuevos.add(c);
  const cargadas = new Map((await catalogo.opciones([...codigosNuevos], "manual")).map((o) => [o.codigo, o]));

  const ops: Op[] = [];
  const errores: string[] = [];
  for (const o of a.operaciones ?? []) {
    const renglon = idOf(o.renglon);
    switch (o.tipo) {
      case "elegir":
      case "agregar_opcion": {
        if (!o.codigo) break;
        const nueva = cargadas.get(o.codigo);
        if (nueva) ops.push({ op: "agregar_opcion", renglon, opcion: nueva, elegir: o.tipo === "elegir" });
        else if (o.tipo === "elegir") ops.push({ op: "elegir", renglon, codigo: o.codigo });
        else if (!propuesta.renglones[o.renglon - 1]?.opciones.some((x) => x.codigo === o.codigo)) errores.push(`Código inexistente: ${o.codigo}`);
        break;
      }
      case "descartar_opcion":
        if (o.codigo) ops.push({ op: "descartar_opcion", renglon, codigo: o.codigo });
        break;
      case "cantidad":
        if (o.cantidad) ops.push({ op: "cantidad", renglon, cantidad: o.cantidad });
        break;
      case "quitar":
        ops.push({ op: "quitar", renglon });
        break;
      case "restaurar":
        ops.push({ op: "restaurar", renglon });
        break;
      case "duda":
        ops.push({ op: "duda", renglon, texto: o.texto });
        break;
    }
  }
  for (const [k, n] of (a.nuevos_renglones ?? []).entries()) {
    const opciones = (n.codigos ?? []).flatMap((c) => (cargadas.has(c) ? [cargadas.get(c)!] : []));
    const cantidad = n.cantidad > 0 ? n.cantidad : 1;
    const elegido = opciones.find((o) => o.costo !== null)?.codigo ?? null;
    ops.push({
      op: "agregar_renglon",
      renglon: {
        id: `m${Date.now().toString(36)}${k}`,
        texto_cliente: n.texto_cliente,
        cantidad,
        unidad: null,
        interpretacion: null,
        opciones,
        elegido,
        recomendado: elegido,
        descartados: [],
        confianza: "media",
        dudas: opciones.length ? null : "Sin producto en el catálogo",
        quitado: false,
      },
    });
  }
  const res = applyOps(propuesta, ops);
  const avisos = [...errores, ...res.errores];
  return {
    propuesta: res.propuesta,
    respuesta: [a.respuesta?.trim(), avisos.length ? `(No se pudo: ${avisos.join("; ")})` : ""].filter(Boolean).join(" "),
    cambios: res.cambios,
    reglaPropuesta: a.regla_propuesta?.trim() || null,
  };
}

/** Opciones para el buscador manual de la tabla. */
export async function buscarOpciones(client: SupabaseClient, workspaceId: string, texto: string): Promise<Opcion[]> {
  return new CatalogoCotizador(client, workspaceId).buscar(texto, 15);
}
