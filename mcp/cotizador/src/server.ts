// =============================================================================
// MCP "cotizador": la mesa de cotización de Claude Code (BRIEF §5, ARQUITECTURA §1).
//
// Reglas que este servidor garantiza:
//  * Sin SQL libre: solo tools acotadas.
//  * Sin tool de aprobar ni de enviar: solo guarda borradores (listo_para_aprobar).
//  * Precios siempre desde src/lib/pricing.ts (calcularPresupuesto).
//  * Opera con el JWT de la persona logueada: la RLS aplica sus permisos y todo
//    queda atribuido a ella. Nunca usa la secret key.
// =============================================================================
import { McpServer } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { checkBotOutput } from "../../../src/lib/agent/guardrails.ts";
import { SupabaseStockProvider } from "../../../src/lib/stock/supabase-provider.ts";
import { normalizeCustomerText } from "../../../src/lib/text/normalize.ts";
import type { Redondeo } from "../../../src/lib/pricing.ts";
import { markupToMargenPct, priceDraft, type DraftItemInput } from "./draft.ts";
import { log } from "./log.ts";
import { resolveMembership, type Membership, type Role } from "./supabase.ts";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const COTIZADORES: Role[] = ["admin", "vendedor"];

export function createCotizadorServer(client: SupabaseClient) {
  const server = new McpServer({ name: "cotizador", version: "0.1.0" });
  let membership: Membership | null = null;

  async function session(): Promise<Membership> {
    // Se resuelve en cada arranque y se cachea; si el token venció, supabase-js lo refresca.
    if (!membership) membership = await resolveMembership(client);
    return membership;
  }

  /** Envoltura común: sesión, rol, timing, log en tool_call_logs y errores legibles. */
  function tool<S extends z.ZodObject>(
    name: string,
    config: { description: string; input: S; roles?: Role[]; readOnly?: boolean },
    handler: (args: z.infer<S>, m: Membership) => Promise<unknown>,
  ) {
    const cb = async (args: z.infer<S>): Promise<ToolResult> => {
      const started = Date.now();
      let m: Membership | null = null;
      try {
        m = await session();
        const roles = config.roles ?? COTIZADORES;
        if (!roles.includes(m.role)) {
          throw new Error(`Tu rol (${m.role}) no puede usar "${name}". Requiere: ${roles.join(" o ")}.`);
        }
        const out = await handler(args, m);
        const text = typeof out === "string" ? out : JSON.stringify(out, null, 2);
        void audit(m, name, args, text.slice(0, 300), true, Date.now() - started);
        return { content: [{ type: "text", text }] };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log.error(`[${name}]`, msg);
        if (m) void audit(m, name, args, msg, false, Date.now() - started);
        return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
      }
    };
    // El SDK valida `args` contra inputSchema antes de invocar el callback.
    server.registerTool(
      name,
      {
        description: config.description,
        inputSchema: config.input,
        annotations: { readOnlyHint: config.readOnly ?? false, openWorldHint: false },
      },
      cb as never,
    );
  }

  async function audit(m: Membership, toolName: string, input: unknown, summary: string, ok: boolean, ms: number) {
    const { error } = await client.rpc("log_tool_call", {
      p_workspace: m.workspaceId,
      p_source: "mcp",
      p_tool: toolName,
      p_input: input ?? {},
      p_output_summary: summary,
      p_ok: ok,
      p_ms: ms,
    });
    if (error) log.warn("log_tool_call falló:", error.message);
  }

  const provider = (m: Membership) => new SupabaseStockProvider(client, m.workspaceId);

  async function pricingContext(m: Membership, lista: number | string, ivaModo: "mas_iva" | "iva_incluido") {
    const listQuery = client.from("price_lists").select("id, nombre, orden, markup_pct, aviso_sin_margen, activa").eq("workspace_id", m.workspaceId);
    const { data: pl, error } = typeof lista === "number" ? await listQuery.eq("orden", lista).maybeSingle() : await listQuery.eq("id", lista).maybeSingle();
    if (error) throw new Error(error.message);
    if (!pl || !pl.activa) throw new Error(`Lista de precios "${lista}" inexistente o inactiva`);
    const { data: ps } = await client.from("pricing_settings").select("iva_pct, redondeo, validez_dias").eq("workspace_id", m.workspaceId).maybeSingle();
    return {
      priceListId: pl.id as string,
      validezDias: (ps?.validez_dias as number | undefined) ?? 7,
      ctx: {
        markupPct: Number(pl.markup_pct),
        listaNombre: pl.nombre as string,
        avisoSinMargen: Boolean(pl.aviso_sin_margen),
        ivaModo,
        ivaPct: Number(ps?.iva_pct ?? 21),
        redondeo: (ps?.redondeo as Redondeo | undefined) ?? undefined,
      },
    };
  }

  async function loadCatalog(m: Membership, codigos: string[]) {
    const p = provider(m);
    const [productos, costos, stock] = await Promise.all([p.porCodigos(codigos), p.costo(codigos), p.stock(codigos)]);
    return { productos, costos, stock };
  }

  const itemSchema = z.object({
    codigo: z.string().describe("Código del producto en el catálogo"),
    cantidad: z.number().positive(),
    renglon_id: z.string().optional().describe("id del renglón del pedido que cubre esta línea"),
    renglon_cliente: z.string().optional().describe("Texto tal cual lo pidió el cliente"),
    propuesto_codigo: z.string().optional().describe("Código que propusiste originalmente, si el humano lo cambió"),
    precio_unitario_manual: z.number().nonnegative().optional().describe("Solo si el humano fija a mano el precio de esta línea"),
    es_alternativa: z.boolean().optional().describe("Alternativa opcional: se muestra pero no suma al total"),
    confianza: z.enum(["alta", "media", "baja"]).optional(),
    origen: z.enum(["equivalencia", "regla", "busqueda", "manual"]).optional(),
    dudas: z.string().optional(),
  });
  const listaSchema = z
    .union([z.number().int().min(1), z.string().uuid()])
    .describe("Número de lista (1–8) o id. La ELIGE EL HUMANO: nunca la elijas vos.");
  const ivaSchema = z.enum(["mas_iva", "iva_incluido"]).describe("Lo decide el humano: '+ IVA' o 'IVA incluido'");

  // ---------------------------------------------------------------------------
  tool(
    "quien_soy",
    { description: "Muestra con qué usuario, rol y workspace está operando la mesa de cotización.", input: z.object({}), roles: ["admin", "vendedor", "viewer"], readOnly: true },
    async (_a, m) => ({ email: m.email, rol: m.role, workspace: m.workspaceName }),
  );

  tool(
    "listar_pedidos_pendientes",
    {
      description: "Lista los pedidos de cotización pendientes (y en cotización), del más antiguo al más nuevo, con cliente, tipo de cliente y renglones.",
      input: z.object({ incluir_en_cotizacion: z.boolean().default(true), limite: z.number().int().min(1).max(50).default(20) }),
      readOnly: true,
    },
    async ({ incluir_en_cotizacion, limite }, m) => {
      const estados = incluir_en_cotizacion ? ["pendiente_cotizar", "en_cotizacion"] : ["pendiente_cotizar"];
      const { data, error } = await client
        .from("quote_requests")
        .select("id, estado, renglones, recibido_at, indicaciones_cambio, tomado_por, contacts(nombre, tipo_cliente, razon_social)")
        .eq("workspace_id", m.workspaceId)
        .in("estado", estados)
        .order("recibido_at", { ascending: true })
        .limit(limite);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => {
        const c = (Array.isArray(r.contacts) ? r.contacts[0] : r.contacts) as { nombre: string | null; tipo_cliente: string | null; razon_social: string | null } | null;
        return {
          id: r.id,
          estado: r.estado,
          cliente: c?.razon_social ?? c?.nombre ?? "(sin nombre)",
          tipo_cliente: c?.tipo_cliente ?? "sin definir",
          renglones: (r.renglones as unknown[]).length,
          recibido_at: r.recibido_at,
          con_indicaciones_de_cambio: Boolean(r.indicaciones_cambio),
          tomado_por_otro: Boolean(r.tomado_por && r.tomado_por !== m.userId),
        };
      });
    },
  );

  tool(
    "leer_pedido",
    {
      description:
        "Lee un pedido completo: renglones del cliente, adjuntos (con texto transcripto/OCR y URL firmada), tipo de cliente, historial de presupuestos y listas usadas antes, indicaciones de cambio y la revisión actual si es una re-cotización. Por defecto lo marca 'en cotización' a tu nombre.",
      input: z.object({ id: z.string().uuid(), tomar: z.boolean().default(true) }),
    },
    async ({ id, tomar }) => {
      // La RLS limita el pedido al workspace del usuario.
      if (tomar) {
        const { error } = await client.rpc("take_quote_request", { p_request_id: id });
        if (error) throw new Error(error.message);
      }
      const { data: r, error } = await client
        .from("quote_requests")
        .select("id, estado, renglones, adjuntos, texto_original, indicaciones_cambio, recibido_at, contact_id, contacts(id, nombre, tipo_cliente, razon_social, cuit, tags)")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!r) throw new Error("Pedido no encontrado");

      type Adj = { storage_path?: string; mime?: string; filename?: string; media_text?: string };
      const adjuntos = await Promise.all(
        ((r.adjuntos as Adj[]) ?? []).map(async (a) => {
          let url: string | null = null;
          if (a.storage_path) {
            const { data } = await client.storage.from("wa-media").createSignedUrl(a.storage_path, 3600);
            url = data?.signedUrl ?? null;
          }
          return { tipo: a.mime, archivo: a.filename, texto_extraido: a.media_text ?? null, url_firmada_1h: url };
        }),
      );

      const { data: historial } = await client
        .from("quotes")
        .select("numero, estado, price_list_name, iva_modo, total, created_at")
        .eq("contact_id", r.contact_id)
        .neq("quote_request_id", id)
        .order("created_at", { ascending: false })
        .limit(5);

      const { data: actual } = await client
        .from("quotes")
        .select("id, numero, estado, revision_actual, price_list_name, iva_modo, pedido_cambios, quote_items(orden, renglon_cliente, codigo, descripcion, cantidad, precio_unitario, es_alternativa)")
        .eq("quote_request_id", id)
        .maybeSingle();

      const contacto = Array.isArray(r.contacts) ? r.contacts[0] : r.contacts;
      return {
        pedido: { id: r.id, estado: r.estado, recibido_at: r.recibido_at, renglones: r.renglones, texto_original: r.texto_original },
        cliente: contacto,
        adjuntos,
        indicaciones_de_cambio: r.indicaciones_cambio,
        presupuesto_actual: actual ?? null,
        historial_presupuestos: historial ?? [],
        listas_usadas_antes: [...new Set((historial ?? []).map((h) => h.price_list_name).filter(Boolean))],
        recordatorio: "Mostrá al humano el tipo de cliente y las listas usadas antes; la lista y el IVA los elige él.",
      };
    },
  );

  tool(
    "buscar_equivalencias",
    {
      description:
        "Busca en la memoria de equivalencias aprendidas (texto del cliente → producto). Consultala SIEMPRE antes que el catálogo. Devuelve confirmaciones/correcciones para estimar confianza.",
      input: z.object({ texto: z.string().min(1), contact_id: z.string().uuid().optional() }),
      readOnly: true,
    },
    async ({ texto, contact_id }, m) => {
      const { data, error } = await client.rpc("search_equivalences", {
        p_workspace: m.workspaceId,
        p_texto: normalizeCustomerText(texto),
        p_contact_id: contact_id ?? null,
        p_limit: 8,
      });
      if (error) throw new Error(error.message);
      return { texto_normalizado: normalizeCustomerText(texto), resultados: data ?? [] };
    },
  );

  tool(
    "buscar_productos",
    {
      description:
        "Busca productos en el catálogo (texto libre, sin acentos, admite código). Normalizá la jerga antes: 'térmica' = interruptor termomagnético, 'disyuntor' = diferencial, 'cajita' = caja de embutir. Devuelve stock pero NO costo.",
      input: z.object({ texto: z.string().min(1), limite: z.number().int().min(1).max(30).default(10), incluir_inactivos: z.boolean().default(false) }),
      readOnly: true,
    },
    async ({ texto, limite, incluir_inactivos }, m) => {
      const p = provider(m);
      const productos = await p.buscar(texto, { limit: limite, incluirInactivos: incluir_inactivos });
      const stock = new Map((await p.stock(productos.map((x) => x.codigo))).map((s) => [s.codigo, s.disponible]));
      return productos.map((x) => ({ ...x, stock: stock.get(x.codigo) ?? 0 }));
    },
  );

  tool(
    "ver_stock",
    { description: "Stock disponible de una lista de códigos.", input: z.object({ codigos: z.array(z.string()).min(1).max(100) }), readOnly: true },
    async ({ codigos }, m) => provider(m).stock(codigos),
  );

  tool(
    "ver_costo",
    {
      description: "Costo unitario (neto) y fecha de actualización de una lista de códigos. Información interna: nunca se envía al cliente.",
      input: z.object({ codigos: z.array(z.string()).min(1).max(100) }),
      readOnly: true,
    },
    async ({ codigos }, m) => {
      const costos = await provider(m).costo(codigos);
      const { data: ps } = await client.from("pricing_settings").select("costo_desactualizado_dias").eq("workspace_id", m.workspaceId).maybeSingle();
      const dias = Number(ps?.costo_desactualizado_dias ?? 30);
      const limite = Date.now() - dias * 86_400_000;
      return costos.map((c) => ({ ...c, desactualizado: new Date(c.actualizadoAt).getTime() < limite }));
    },
  );

  tool(
    "sugerir_alternativas",
    {
      description: "Sugiere productos equivalentes CON stock para un código (sin stock, inactivo o de baja confianza).",
      input: z.object({ codigo: z.string(), limite: z.number().int().min(1).max(15).default(5) }),
      readOnly: true,
    },
    async ({ codigo, limite }, m) => {
      const p = provider(m);
      const [base] = await p.porCodigos([codigo]);
      if (!base) throw new Error(`Código ${codigo} inexistente`);
      // Busca por la descripción sin la marca, prioriza misma categoría y con stock.
      const texto = base.marca ? base.descripcion.replace(new RegExp(base.marca, "ig"), "") : base.descripcion;
      const candidatos = (await p.buscar(texto, { limit: 30 })).filter((x) => x.codigo !== codigo);
      const stock = new Map((await p.stock(candidatos.map((x) => x.codigo))).map((s) => [s.codigo, s.disponible]));
      return candidatos
        .map((x) => ({ ...x, stock: stock.get(x.codigo) ?? 0, misma_categoria: x.categoria === base.categoria }))
        .filter((x) => x.stock > 0)
        .sort((a, b) => Number(b.misma_categoria) - Number(a.misma_categoria) || (b.score ?? 0) - (a.score ?? 0))
        .slice(0, limite);
    },
  );

  tool(
    "leer_reglas_rubro",
    {
      description: "Reglas y preferencias vigentes del negocio (marcas por defecto, unidades de venta, cuándo preguntar). Leelas al empezar cada cotización.",
      input: z.object({ incluir_propuestas: z.boolean().default(false) }),
      readOnly: true,
    },
    async ({ incluir_propuestas }, m) => {
      const estados = incluir_propuestas ? ["vigente", "propuesta"] : ["vigente"];
      const { data, error } = await client
        .from("pricing_knowledge")
        .select("id, regla, categoria, estado, version, updated_at")
        .eq("workspace_id", m.workspaceId)
        .in("estado", estados)
        .order("categoria", { nullsFirst: true });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  );

  tool(
    "listar_listas_precios",
    {
      description: "Las listas de precios (markup sobre costo) y la configuración de IVA/redondeo/validez. Mostralas al humano para que ELIJA la lista.",
      input: z.object({}),
      readOnly: true,
    },
    async (_a, m) => {
      const { data: listas, error } = await client
        .from("price_lists")
        .select("orden, nombre, markup_pct, aviso_sin_margen, activa")
        .eq("workspace_id", m.workspaceId)
        .order("orden");
      if (error) throw new Error(error.message);
      const { data: settings } = await client.from("pricing_settings").select("iva_pct, redondeo, validez_dias, condiciones_default").eq("workspace_id", m.workspaceId).maybeSingle();
      return {
        listas: (listas ?? []).map((l) => ({ ...l, margen_sobre_venta_pct: markupToMargenPct(Number(l.markup_pct)) })),
        configuracion: settings,
      };
    },
  );

  tool(
    "calcular_precios",
    {
      description:
        "Calcula precios con la función de precios del sistema (markup de la lista elegida + IVA + redondeo). Usala SIEMPRE: nunca hagas cuentas vos. Devuelve líneas, subtotal, IVA, total, costo, margen y advertencias.",
      input: z.object({ items: z.array(itemSchema).min(1), lista: listaSchema, iva_modo: ivaSchema }),
      readOnly: true,
    },
    async ({ items, lista, iva_modo }, m) => {
      const { ctx } = await pricingContext(m, lista, iva_modo);
      const priced = priceDraft(items as DraftItemInput[], await loadCatalog(m, items.map((i) => i.codigo)), ctx);
      const rest = { ...priced, rpcItems: undefined };
      return { lista: ctx.listaNombre, markup_pct: ctx.markupPct, iva_modo, iva_pct: ctx.ivaPct, ...rest };
    },
  );

  tool(
    "guardar_borrador",
    {
      description:
        "Guarda el presupuesto como 'listo para aprobar' (nueva revisión si ya existía). Recalcula los precios con la función del sistema. NO aprueba ni envía: la aprobación es solo humana, desde el dashboard. Antes de llamarla, confirmá con el humano la lista y el IVA.",
      input: z.object({
        pedido_id: z.string().uuid(),
        items: z.array(itemSchema).min(1),
        lista: listaSchema,
        iva_modo: ivaSchema,
        validez_dias: z.number().int().min(1).max(90).optional(),
        condiciones: z.string().max(1000).optional().describe("Forma de pago, retiro/envío, plazo para ítems sin stock"),
        notas: z.string().max(2000).optional().describe("Notas internas para quien aprueba"),
      }),
    },
    async ({ pedido_id, items, lista, iva_modo, validez_dias, condiciones, notas }, m) => {
      const { ctx, priceListId, validezDias } = await pricingContext(m, lista, iva_modo);
      const priced = priceDraft(items as DraftItemInput[], await loadCatalog(m, items.map((i) => i.codigo)), ctx);
      const { data, error } = await client.rpc("save_quote_draft", {
        p_request_id: pedido_id,
        p_items: priced.rpcItems,
        p_price_list_id: priceListId,
        p_iva_modo: iva_modo,
        p_totales: { neto: priced.neto, iva: priced.iva, total: priced.total },
        p_validez_dias: validez_dias ?? validezDias,
        p_condiciones: condiciones ?? null,
        p_notas: notas ?? null,
      });
      if (error) throw new Error(error.message);
      const row = (data as { quote_id: string; numero: number; revision: number }[])[0];
      return {
        ok: true,
        presupuesto: `#${row.numero} (rev. ${row.revision})`,
        estado: "listo_para_aprobar",
        total: priced.total,
        margen_pct: priced.margen_pct,
        advertencias: priced.advertencias,
        siguiente_paso: "Aprobar desde el dashboard (Presupuestos). Claude Code no puede aprobar ni enviar.",
        recordatorio: "Si el humano corrigió productos, registrá las equivalencias que correspondan.",
      };
    },
  );

  tool(
    "registrar_equivalencia",
    {
      description:
        "Registra que un texto del cliente corresponde a un producto (memoria de equivalencias). Usala cuando el humano confirma o corrige un producto. Con contact_id queda solo para ese cliente.",
      input: z.object({ texto_cliente: z.string().min(1), codigo: z.string(), contact_id: z.string().uuid().optional() }),
    },
    async ({ texto_cliente, codigo, contact_id }, m) => {
      const [p] = await provider(m).porCodigos([codigo]);
      if (!p) throw new Error(`Código ${codigo} inexistente`);
      const { data, error } = await client.rpc("register_equivalence", {
        p_workspace: m.workspaceId,
        p_texto: normalizeCustomerText(texto_cliente),
        p_product_id: p.id,
        p_contact_id: contact_id ?? null,
      });
      if (error) throw new Error(error.message);
      return { ok: true, id: data, texto_normalizado: normalizeCustomerText(texto_cliente), producto: `${p.codigo} · ${p.descripcion}` };
    },
  );

  tool(
    "proponer_regla",
    {
      description:
        "Propone una regla general del rubro o preferencia del negocio (p.ej. 'en térmicas, por defecto marca X'). Queda pendiente hasta que un admin la acepte en el dashboard.",
      input: z.object({ texto: z.string().min(5).max(1000), categoria: z.string().max(80).optional() }),
    },
    async ({ texto, categoria }, m) => {
      const { data, error } = await client.rpc("propose_rule", { p_workspace: m.workspaceId, p_regla: texto, p_categoria: categoria ?? null });
      if (error) throw new Error(error.message);
      return { ok: true, id: data, estado: "propuesta", nota: "Un admin debe aceptarla en el dashboard para que quede vigente." };
    },
  );

  tool(
    "pedir_aclaracion",
    {
      description:
        "Pide al bot que le haga una pregunta de aclaración al cliente por WhatsApp (p.ej. diámetro del caño, metros o rollo). PROHIBIDO incluir precios, montos, costos, listas o confirmar stock: se valida y se bloquea.",
      input: z.object({ pedido_id: z.string().uuid(), pregunta: z.string().min(5).max(1000) }),
    },
    async ({ pedido_id, pregunta }) => {
      const check = checkBotOutput(pregunta);
      if (!check.ok) {
        throw new Error(
          `La pregunta no se puede enviar al cliente (contiene: ${check.violations.map((v) => `${v.rule} "${v.match}"`).join(", ")}). Reformulala sin precios, montos, costos, listas ni stock.`,
        );
      }
      const { data, error } = await client.rpc("request_clarification", { p_request_id: pedido_id, p_pregunta: pregunta });
      if (error) throw new Error(error.message);
      return { ok: true, id: data, nota: "El bot la enviará respetando la ventana de 24h (template si está cerrada)." };
    },
  );

  tool(
    "listar_presupuestos",
    {
      description: "Lista presupuestos por estado (p.ej. listos para aprobar). Solo lectura: la aprobación se hace en el dashboard.",
      input: z.object({
        estado: z.enum(["listo_para_aprobar", "aprobado", "enviado", "en_negociacion", "en_cotizacion"]).default("listo_para_aprobar"),
        limite: z.number().int().min(1).max(50).default(20),
      }),
      roles: ["admin", "vendedor", "viewer"],
      readOnly: true,
    },
    async ({ estado, limite }, m) => {
      const { data, error } = await client
        .from("quotes")
        .select("numero, revision_actual, estado, price_list_name, iva_modo, total, updated_at, contacts(nombre, razon_social, tipo_cliente)")
        .eq("workspace_id", m.workspaceId)
        .eq("estado", estado)
        .order("updated_at", { ascending: true })
        .limit(limite);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  );

  return server;
}
