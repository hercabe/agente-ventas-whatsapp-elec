"use server";

import { refresh } from "next/cache";
import { audit } from "@/lib/audit";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { approveAndQueue } from "@/lib/quotes/approve";
import { moveQuoteStage } from "@/lib/quotes/move-stage";
import { createAdminClient } from "@/lib/supabase/admin";

export type ActionState = { ok: boolean; message: string } | undefined;

const fail = (e: unknown): ActionState => ({
  ok: false,
  message: e instanceof ForbiddenError ? e.message : e instanceof Error ? e.message : "Error inesperado",
});

// Aprobar: único camino para que un precio llegue al cliente (ARQUITECTURA §1 regla 2).
export async function approveQuoteAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const quoteId = String(fd.get("quoteId"));
    const revision = Number(fd.get("revision"));
    const admin = createAdminClient();

    const { data: q, error } = await admin
      .from("quotes")
      .select("id, estado, price_list_id, quote_request_id, price_lists(aviso_sin_margen, nombre), quote_requests(renglones)")
      .eq("id", quoteId)
      .eq("workspace_id", m.workspaceId)
      .single();
    if (error) throw new Error(error.message);

    const pl = (Array.isArray(q.price_lists) ? q.price_lists[0] : q.price_lists) as { aviso_sin_margen: boolean; nombre: string } | null;
    if (pl?.aviso_sin_margen && fd.get("confirmSinMargen") !== "on") {
      return { ok: false, message: `${pl.nombre} es venta sin margen: confirmá el aviso para aprobar.` };
    }
    const req = (Array.isArray(q.quote_requests) ? q.quote_requests[0] : q.quote_requests) as { renglones: { agregado_post_cotizacion?: boolean }[] } | null;
    if (req?.renglones.some((r) => r.agregado_post_cotizacion) && fd.get("confirmAgregados") !== "on") {
      return { ok: false, message: "El cliente agregó renglones después de la cotización: re-cotizá o confirmá que se envía igual." };
    }

    const r = await approveAndQueue(admin, { quoteId, revision, workspaceId: m.workspaceId, userId: m.id });
    refresh();
    return { ok: true, message: `Presupuesto #${r.numero} (rev. ${r.revision}) aprobado. El bot lo envía al cliente.` };
  } catch (e) {
    return fail(e);
  }
}

// "Volver a la mesa de cotización" con indicaciones (v1, sin ERP).
export async function pedirCambiosAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const quoteId = String(fd.get("quoteId"));
    const indicaciones = String(fd.get("indicaciones") ?? "").trim();
    if (indicaciones.length < 3) return { ok: false, message: "Escribí qué hay que cambiar." };
    const admin = createAdminClient();
    const { data: own } = await admin.from("quotes").select("id").eq("id", quoteId).eq("workspace_id", m.workspaceId).maybeSingle();
    if (!own) throw new Error("Presupuesto no encontrado");
    const { error } = await admin.rpc("request_quote_changes", { p_quote_id: quoteId, p_indicaciones: indicaciones, p_user: m.id });
    if (error) throw new Error(error.message);
    await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: "quote.changes_requested", entity: "quote", entityId: quoteId, data: { indicaciones } });
    refresh();
    return { ok: true, message: "Volvió a la mesa de cotización. Corré /cotizar en Claude Code para generar la nueva revisión." };
  } catch (e) {
    return fail(e);
  }
}

export async function descartarAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const quoteId = String(fd.get("quoteId"));
    const motivo = String(fd.get("motivo") ?? "").trim() || null;
    const admin = createAdminClient();
    const { data: own } = await admin.from("quotes").select("id").eq("id", quoteId).eq("workspace_id", m.workspaceId).maybeSingle();
    if (!own) throw new Error("Presupuesto no encontrado");
    const { error } = await admin.rpc("discard_quote", { p_quote_id: quoteId, p_motivo: motivo, p_user: m.id });
    if (error) throw new Error(error.message);
    await audit(admin, { workspaceId: m.workspaceId, actorId: m.id, action: "quote.discarded", entity: "quote", entityId: quoteId, data: { motivo } });
    refresh();
    return { ok: true, message: "Presupuesto descartado." };
  } catch (e) {
    return fail(e);
  }
}

// Cierre comercial: lo decide el humano (BRIEF §9).
export async function moverEtapaAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const m = await requireRole(["admin", "vendedor"]);
    const r = await moveQuoteStage(createAdminClient(), {
      workspaceId: m.workspaceId,
      actorId: m.id,
      quoteId: String(fd.get("quoteId")),
      estado: String(fd.get("estado")),
      motivo: String(fd.get("motivo") ?? ""),
    });
    if (!r.ok) return r;
    refresh();
    return { ok: true, message: "Etapa actualizada." };
  } catch (e) {
    return fail(e);
  }
}
