"use server";

import { refresh } from "next/cache";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type EqState = { ok: boolean; message: string } | undefined;
const fail = (e: unknown): EqState => ({ ok: false, message: e instanceof ForbiddenError || e instanceof Error ? e.message : "Error inesperado" });

export async function deleteEquivalence(_: EqState, fd: FormData): Promise<EqState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const { error } = await supabase.from("product_equivalences").delete().eq("id", String(fd.get("id"))).eq("workspace_id", m.workspaceId);
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, message: "Equivalencia borrada." };
  } catch (e) {
    return fail(e);
  }
}

export async function ruleAction(_: EqState, fd: FormData): Promise<EqState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const op = String(fd.get("op"));
    if (op === "add") {
      const regla = String(fd.get("regla") ?? "").trim();
      if (regla.length < 5) return { ok: false, message: "Escribí la regla." };
      const { error } = await supabase.from("pricing_knowledge").insert({ workspace_id: m.workspaceId, regla, categoria: String(fd.get("categoria") ?? "") || null, estado: "vigente", autor: m.id, aceptada_por: m.id, aceptada_at: new Date().toISOString() });
      if (error) throw new Error(error.message);
    } else {
      const id = String(fd.get("id"));
      const patch = op === "accept" ? { estado: "vigente", aceptada_por: m.id, aceptada_at: new Date().toISOString() } : op === "archive" ? { estado: "archivada" } : null;
      if (!patch) return { ok: false, message: "Operación inválida" };
      const { error } = await supabase.from("pricing_knowledge").update(patch).eq("id", id).eq("workspace_id", m.workspaceId);
      if (error) throw new Error(error.message);
    }
    refresh();
    return { ok: true, message: "Reglas actualizadas." };
  } catch (e) {
    return fail(e);
  }
}
