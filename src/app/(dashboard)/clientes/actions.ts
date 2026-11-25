"use server";

import { refresh } from "next/cache";
import { audit } from "@/lib/audit";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { CLIENT_ESTADO_KEYS } from "@/lib/clients/estados";
import { moveQuoteStage } from "@/lib/quotes/move-stage";
import { canMoveStage } from "@/lib/quotes/stages";
import { createAdminClient } from "@/lib/supabase/admin";

export type ClienteState = { ok: boolean; message: string } | undefined;
const fail = (e: unknown): ClienteState => ({ ok: false, message: e instanceof ForbiddenError || e instanceof Error ? e.message : "Error inesperado" });

/**
 * Estado y próximo seguimiento del cliente.
 *  - "" = automático (borra el override).
 *  - Si el estado elegido es una etapa comercial (negociación/aceptado/ganado/perdido)
 *    y el presupuesto activo admite esa transición, se mueve la etapa del presupuesto
 *    (fuente de verdad) en lugar de guardar un override.
 *  - Cualquier otro cambio queda como override manual, vigente hasta el próximo evento.
 */
export async function saveSeguimientoAction(_: ClienteState, fd: FormData): Promise<ClienteState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const admin = createAdminClient();
    const contactId = String(fd.get("contactId"));
    const estado = String(fd.get("estado") ?? "");
    const motivo = String(fd.get("motivo") ?? "").trim() || null;
    const proximo = String(fd.get("proximo_seguimiento") ?? "").trim() || null;
    const nota = String(fd.get("seguimiento_nota") ?? "").trim() || null;

    if (estado && !CLIENT_ESTADO_KEYS.includes(estado)) return { ok: false, message: "Estado inválido." };
    if (proximo && !/^\d{4}-\d{2}-\d{2}$/.test(proximo)) return { ok: false, message: "Fecha de seguimiento inválida." };

    const { data: c } = await admin
      .from("client_overview")
      .select("id, estado, estado_manual, estado_es_manual, quote_id, quote_estado, proximo_seguimiento, seguimiento_nota")
      .eq("id", contactId)
      .eq("workspace_id", m.workspaceId)
      .maybeSingle();
    if (!c) throw new Error("Cliente no encontrado");

    const patch: Record<string, unknown> = { proximo_seguimiento: proximo, seguimiento_nota: nota };
    const actual = c.estado_es_manual ? c.estado_manual : "";
    let mensaje = "Seguimiento guardado.";

    if (estado !== actual) {
      if (estado && c.quote_id && canMoveStage(c.quote_estado, estado)) {
        const r = await moveQuoteStage(admin, { workspaceId: m.workspaceId, actorId: m.id, quoteId: c.quote_id, estado, motivo });
        if (!r.ok) return r;
        Object.assign(patch, { estado_manual: null, estado_manual_at: null, estado_manual_por: null });
        mensaje = "Se movió la etapa del presupuesto.";
      } else if (estado) {
        Object.assign(patch, { estado_manual: estado, estado_manual_at: new Date().toISOString(), estado_manual_por: m.id });
        mensaje = "Estado actualizado (manual).";
      } else {
        Object.assign(patch, { estado_manual: null, estado_manual_at: null, estado_manual_por: null });
        mensaje = "El estado vuelve a ser automático.";
      }
      await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: "contact.estado_changed", entity: "contact", entityId: contactId, data: { from: c.estado, to: estado || "automatico", motivo } });
    }

    const { error } = await admin.from("contacts").update(patch).eq("id", contactId).eq("workspace_id", m.workspaceId);
    if (error) throw new Error(error.message);
    if (proximo !== c.proximo_seguimiento || nota !== c.seguimiento_nota) {
      await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: "contact.seguimiento_updated", entity: "contact", entityId: contactId, data: { proximo_seguimiento: proximo, nota } });
    }
    refresh();
    return { ok: true, message: mensaje };
  } catch (e) {
    return fail(e);
  }
}

/** Días sin actividad para marcar "Sin actividad" (Configuración, solo admin). */
export async function saveClientSettingsAction(_: ClienteState, fd: FormData): Promise<ClienteState> {
  try {
    const m = await requireRole(["admin"]);
    const dias = Number(fd.get("dias_inactividad"));
    if (!Number.isInteger(dias) || dias < 1 || dias > 365) return { ok: false, message: "Ingresá un número de días entre 1 y 365." };
    const admin = createAdminClient();
    const { error } = await admin.from("client_settings").upsert({ workspace_id: m.workspaceId, dias_inactividad: dias }, { onConflict: "workspace_id" });
    if (error) throw new Error(error.message);
    await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: "settings.clients_updated", entity: "client_settings", data: { dias_inactividad: dias } });
    refresh();
    return { ok: true, message: "Guardado." };
  } catch (e) {
    return fail(e);
  }
}
