import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export type RawLine = { texto_cliente: string; cantidad: number | null; unidad: string | null; notas: string | null };

// Registra renglones en el pedido abierto del contacto (o crea uno nuevo).
// "Si el cliente agrega cosas después, se suman al mismo pedido mientras no esté enviado" (BRIEF §4).
// Idempotente por lote (batch_id).
export async function registerRequestLines(
  admin: SupabaseClient,
  a: { workspaceId: string; contactId: string; conversationId: string; batchId: string; lines: RawLine[]; textoOriginal: string; adjuntos?: unknown[] },
): Promise<{ requestId: string; created: boolean; added: number; postCotizacion: boolean }> {
  const lines = a.lines.filter((l) => l.texto_cliente?.trim());
  const { data: open } = await admin
    .from("quote_requests")
    .select("id, estado, renglones, adjuntos, texto_original, quotes(estado)")
    .eq("contact_id", a.contactId)
    .in("estado", ["pendiente_cotizar", "en_cotizacion", "cotizado"])
    .order("recibido_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const quoteEstado = open ? ((Array.isArray(open.quotes) ? open.quotes[0] : open.quotes) as { estado: string } | null)?.estado : null;
  const canAppend = open && (!quoteEstado || ["en_cotizacion", "listo_para_aprobar", "borrador"].includes(quoteEstado));

  if (open && canAppend) {
    const existing = open.renglones as { batch_id?: string }[];
    if (existing.some((r) => r.batch_id === a.batchId)) return { requestId: open.id, created: false, added: 0, postCotizacion: false };
    const post = open.estado === "cotizado";
    const nuevos = lines.map((l) => ({ id: randomUUID().slice(0, 8), ...l, batch_id: a.batchId, ...(post ? { agregado_post_cotizacion: true } : {}) }));
    await admin
      .from("quote_requests")
      .update({
        renglones: [...existing, ...nuevos],
        adjuntos: [...((open.adjuntos as unknown[]) ?? []), ...(a.adjuntos ?? [])],
        texto_original: [open.texto_original, a.textoOriginal].filter(Boolean).join("\n---\n"),
      })
      .eq("id", open.id);
    if (post) await notify(admin, a.workspaceId, "pedido.agregado", "El cliente agregó ítems a un pedido ya cotizado", open.id);
    return { requestId: open.id, created: false, added: nuevos.length, postCotizacion: post };
  }

  const { data: created, error } = await admin
    .from("quote_requests")
    .insert({
      workspace_id: a.workspaceId,
      contact_id: a.contactId,
      conversation_id: a.conversationId,
      origen: "bot",
      texto_original: a.textoOriginal,
      adjuntos: a.adjuntos ?? [],
      renglones: lines.map((l) => ({ id: randomUUID().slice(0, 8), ...l, batch_id: a.batchId })),
    })
    .select("id")
    .single();
  if (error) throw new Error(`quote_requests: ${error.message}`);

  const { data: contact } = await admin.from("contacts").select("nombre, razon_social, profile_name").eq("id", a.contactId).single();
  await notify(admin, a.workspaceId, "pedido.nuevo", `Nuevo pedido de ${contact?.razon_social ?? contact?.nombre ?? contact?.profile_name ?? "un cliente"} (${lines.length} renglones)`, created.id);
  return { requestId: created.id, created: true, added: lines.length, postCotizacion: false };
}

export async function notify(admin: SupabaseClient, workspaceId: string, type: string, title: string, entityId?: string, body?: string) {
  await admin.from("notifications").insert({ workspace_id: workspaceId, type, title, body: body ?? null, entity: type.split(".")[0], entity_id: entityId ?? null });
}
