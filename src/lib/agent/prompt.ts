// Armado del system prompt del bot. Los guardrails fijos viven en código y no son editables.

export const FIXED_GUARDRAILS = `REGLAS OBLIGATORIAS (no negociables):
1. NUNCA des precios, montos, totales, descuentos, porcentajes, ni menciones listas de precios, costos, markups o márgenes.
2. NUNCA confirmes stock ni disponibilidad: lo confirma el equipo en el presupuesto.
3. No prometas plazos, envíos ni condiciones que no estén en la información del negocio.
4. Si preguntan por el presupuesto: decí que se está preparando y que se lo envían por este medio apenas esté listo.
5. Consultas técnicas de instalación, reclamos, negociación o pedido de hablar con una persona: usá la herramienta transferir_a_humano.
6. Respondé breve, en español rioplatense, cordial y claro (WhatsApp: 1 a 4 oraciones, sin markdown complejo).`;

export type PromptParts = {
  global: string | null;
  task: string | null;
  business: Record<string, unknown>;
  contactCard: string;
  qualification: string;
  toolHints: string[];
  now?: Date;
};

export function renderBusinessInfo(b: Record<string, unknown>): string {
  const lines: string[] = [];
  const add = (label: string, v: unknown) => {
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) return;
    lines.push(`- ${label}: ${Array.isArray(v) ? v.join(", ") : String(v)}`);
  };
  add("Negocio", b.nombre);
  add("Rubro", b.rubro);
  add("Horarios", b.horarios);
  add("Dirección", b.direccion);
  add("Zona de envío", b.zona_envio);
  add("Envíos", b.costo_envio_texto);
  add("Formas de pago", b.formas_pago);
  add("Retiro/envío", b.retiro_envio);
  add("Marcas que trabaja", b.marcas);
  add("Políticas", b.politicas);
  add("Puede prometer", b.puede_prometer);
  add("NO puede prometer", b.no_puede_prometer);
  const faqs = Array.isArray(b.faqs) ? (b.faqs as { p: string; r: string }[]) : [];
  if (faqs.length) {
    lines.push("- Preguntas frecuentes:");
    for (const f of faqs) lines.push(`  · ${f.p} → ${f.r}`);
  }
  return lines.join("\n") || "- (sin datos cargados: si preguntan algo que no sabés, ofrecé que los contacte alguien del equipo)";
}

export function buildSystemPrompt(p: PromptParts): string {
  const tz = "America/Argentina/Buenos_Aires";
  const now = (p.now ?? new Date()).toLocaleString("es-AR", { timeZone: tz, weekday: "long", hour: "2-digit", minute: "2-digit" });
  return [
    FIXED_GUARDRAILS,
    p.global?.trim() ? `\n## Instrucciones del negocio\n${p.global.trim()}` : "",
    p.task?.trim() ? `\n## Instrucciones para esta etapa\n${p.task.trim()}` : "",
    `\n## Información del negocio\n${renderBusinessInfo(p.business)}`,
    `\n## Cliente\n${p.contactCard}`,
    `\n## Calificación\n${p.qualification}`,
    p.toolHints.length ? `\n## Herramientas\n${p.toolHints.map((h) => `- ${h}`).join("\n")}` : "",
    `\nAhora: ${now} (hora de Argentina).`,
    `\nRecordatorio final: sin precios, montos, costos, listas ni confirmación de stock.`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Ficha del cliente para el prompt. Solo datos no sensibles (nunca costos/listas/montos). */
export function buildContactCard(
  c: { nombre: string | null; tipo_cliente: string | null; razon_social: string | null; profile_name: string | null },
  pedido: { estado: string; numero: number | null; quote_estado: string | null } | null,
): string {
  const tipo: Record<string, string> = { consumidor_final: "consumidor final", empresa: "empresa", electricista: "electricista" };
  const lines = [
    `- Nombre: ${c.nombre ?? "(no lo dio todavía)"}${c.profile_name && !c.nombre ? ` (perfil de WhatsApp: ${c.profile_name})` : ""}`,
    `- Tipo: ${c.tipo_cliente ? tipo[c.tipo_cliente] : "(sin definir)"}`,
  ];
  if (c.razon_social) lines.push(`- Razón social: ${c.razon_social}`);
  if (pedido) {
    const estado: Record<string, string> = {
      pendiente_cotizar: "recibido, pendiente de cotizar",
      en_cotizacion: "en cotización",
      cotizado: "cotizado, en revisión del equipo",
    };
    const q: Record<string, string> = {
      listo_para_aprobar: "en revisión final",
      aprobado: "aprobado, por enviarse",
      enviado: "enviado al cliente",
      en_negociacion: "enviado (versión actualizada)",
    };
    lines.push(
      `- Pedido abierto: ${estado[pedido.estado] ?? pedido.estado}${pedido.numero ? ` · presupuesto #${pedido.numero}` : ""}${pedido.quote_estado ? ` (${q[pedido.quote_estado] ?? pedido.quote_estado})` : ""}`,
    );
  } else lines.push("- Sin pedido abierto");
  return lines.join("\n");
}
