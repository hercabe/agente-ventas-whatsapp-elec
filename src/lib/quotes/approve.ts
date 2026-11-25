import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { audit, logEvent } from "@/lib/audit";
import { enqueueJob } from "@/lib/jobs/queue";
import { buildApprovedSnapshot, type ApprovedSnapshot } from "./render";

// Orquestación de la aprobación (ARQUITECTURA §4):
//   requireRole (en la Server Action) → approve_quote (congela snapshot) →
//   apply_learning → job quote.send (idempotente por revisión) → audit.
// Usa el cliente admin; el rol ya fue verificado por quien llama.

export type QuoteForApproval = {
  id: string;
  workspace_id: string;
  numero: number;
  revision_actual: number;
  estado: string;
  enviado_revision: number | null;
  iva_modo: "mas_iva" | "iva_incluido";
  iva_pct: number;
  neto: number;
  iva: number;
  total: number;
  validez_hasta: string | null;
  condiciones: string | null;
  quote_request_id: string;
  contact: { nombre: string | null; razon_social: string | null; cuit: string | null };
  revision: { lineas: SnapshotLine[] };
  workspace_name: string;
};

type SnapshotLine = {
  codigo: string | null;
  descripcion: string;
  unidad: string | null;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  es_alternativa: boolean;
  sin_stock: boolean;
};

/** Carga todo lo necesario para la vista previa / aprobación, validando el workspace. */
export async function loadQuoteForApproval(admin: SupabaseClient, quoteId: string, workspaceId: string): Promise<QuoteForApproval> {
  const { data: q, error } = await admin
    .from("quotes")
    .select(
      "id, workspace_id, numero, revision_actual, estado, enviado_revision, iva_modo, iva_pct, neto, iva, total, validez_hasta, condiciones, quote_request_id, contacts(nombre, razon_social, cuit), workspaces(name)",
    )
    .eq("id", quoteId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!q) throw new Error("Presupuesto no encontrado");
  const { data: rev, error: revErr } = await admin
    .from("quote_revisions")
    .select("lineas")
    .eq("quote_id", quoteId)
    .eq("revision", q.revision_actual)
    .single();
  if (revErr) throw new Error(revErr.message);
  const one = <T,>(x: T | T[] | null): T | null => (Array.isArray(x) ? (x[0] ?? null) : x);
  return {
    ...(q as unknown as Omit<QuoteForApproval, "contact" | "revision" | "workspace_name">),
    contact: one(q.contacts as never) ?? { nombre: null, razon_social: null, cuit: null },
    revision: { lineas: rev.lineas as SnapshotLine[] },
    workspace_name: (one(q.workspaces as never) as { name: string } | null)?.name ?? "",
  };
}

export function snapshotFor(q: QuoteForApproval, businessName?: string): ApprovedSnapshot {
  return buildApprovedSnapshot({
    numero: q.numero,
    revision: q.revision_actual,
    actualizado: q.enviado_revision !== null && q.enviado_revision < q.revision_actual,
    negocio: { nombre: businessName || q.workspace_name },
    cliente: q.contact,
    lineas: q.revision.lineas,
    iva_modo: q.iva_modo,
    iva_pct: q.iva_pct,
    neto: q.neto,
    iva: q.iva,
    total: q.total,
    validez_hasta: q.validez_hasta,
    condiciones: q.condiciones,
  });
}

export async function approveAndQueue(
  admin: SupabaseClient,
  args: { quoteId: string; revision: number; workspaceId: string; userId: string; businessName?: string },
) {
  const q = await loadQuoteForApproval(admin, args.quoteId, args.workspaceId);
  if (q.revision_actual !== args.revision) {
    throw new Error(`La revisión ${args.revision} ya no es la actual (rev. ${q.revision_actual}). Recargá la página.`);
  }
  const snapshot = snapshotFor(q, args.businessName);

  const { error: apErr } = await admin.rpc("approve_quote", {
    p_quote_id: q.id,
    p_revision: args.revision,
    p_user: args.userId,
    p_snapshot: snapshot,
  });
  if (apErr) throw new Error(apErr.message);

  const { data: learned, error: lErr } = await admin.rpc("apply_learning", { p_quote_id: q.id, p_user: args.userId });
  if (lErr) await logEvent(admin, { workspaceId: q.workspace_id, type: "learning.error", entity: "quote", entityId: q.id, level: "error", data: { error: lErr.message } });

  const jobId = await enqueueJob(admin, {
    workspaceId: q.workspace_id,
    type: "quote.send",
    payload: { quoteId: q.id, revision: args.revision },
    idempotencyKey: `quote:${q.id}:rev:${args.revision}`,
  });

  await audit(admin, {
    workspaceId: q.workspace_id,
    actorId: args.userId,
    action: "quote.approved",
    entity: "quote",
    entityId: q.id,
    data: { numero: q.numero, revision: args.revision, total: q.total, equivalencias_confirmadas: learned ?? 0, job_id: jobId },
  });
  return { numero: q.numero, revision: args.revision, jobId };
}
