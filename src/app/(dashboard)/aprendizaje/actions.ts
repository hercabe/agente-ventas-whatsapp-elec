"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { ForbiddenError, requireRole } from "@/lib/auth";
import { SupabaseStockProvider } from "@/lib/stock/supabase-provider";
import { createClient } from "@/lib/supabase/server";
import { normalizeSearchText } from "@/lib/text/normalize";

export type EqState = { ok: boolean; message: string } | undefined;
const fail = (e: unknown): EqState => ({ ok: false, message: e instanceof ForbiddenError || e instanceof Error ? e.message : "Error inesperado" });
const uuid = z.uuid();
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const dupMsg = (msg: string, fallback: string) => (/duplicate key|unique/i.test(msg) ? fallback : msg);

/** Códigos separados por coma, espacio o renglón → product_id (todos deben existir). */
async function productIds(client: Awaited<ReturnType<typeof createClient>>, workspaceId: string, raw: string) {
  const codigos = [...new Set(raw.split(/[\s,;]+/).map((c) => c.trim()).filter(Boolean))];
  if (!codigos.length) throw new Error("Escribí al menos un código de producto.");
  const { data, error } = await client.from("products").select("id, codigo").eq("workspace_id", workspaceId).in("codigo", codigos);
  if (error) throw new Error(error.message);
  const found = new Map((data ?? []).map((p) => [p.codigo, p.id as string]));
  const faltan = codigos.filter((c) => !found.has(c));
  if (faltan.length) throw new Error(`No existen en el catálogo: ${faltan.join(", ")}`);
  return codigos.map((c) => found.get(c)!);
}

// ---------------------------------------------------------------------------
// Equivalencias (texto del cliente → uno o varios productos)
// ---------------------------------------------------------------------------

/** Alta: un texto con uno o varios códigos (también sirve para sumar productos a un texto existente). */
export async function addEquivalenceAction(_: EqState, fd: FormData): Promise<EqState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const texto = str(fd, "texto");
    if (!normalizeSearchText(texto)) return { ok: false, message: "Escribí el texto del cliente." };
    const ids = await productIds(supabase, m.workspaceId, str(fd, "codigos"));
    for (const id of ids) {
      const { error } = await supabase.rpc("register_equivalence", { p_workspace: m.workspaceId, p_texto: texto, p_product_id: id, p_contact_id: null });
      if (error) throw new Error(error.message);
    }
    refresh();
    return { ok: true, message: ids.length > 1 ? `${ids.length} productos asociados.` : "Equivalencia guardada." };
  } catch (e) {
    return fail(e);
  }
}

/** Cambia el texto de un grupo (todas las filas con ese texto y el mismo alcance). */
export async function renameEquivalenceAction(_: EqState, fd: FormData): Promise<EqState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const viejo = str(fd, "viejo");
    const nuevo = normalizeSearchText(str(fd, "texto"));
    const contact = str(fd, "contact_id");
    if (!nuevo) return { ok: false, message: "El texto no puede quedar vacío." };
    if (nuevo === viejo) return { ok: true, message: "Sin cambios." };
    let q = supabase.from("product_equivalences").update({ texto_normalizado: nuevo }).eq("workspace_id", m.workspaceId).eq("texto_normalizado", viejo);
    q = contact ? q.eq("contact_id", uuid.parse(contact)) : q.is("contact_id", null);
    const { error } = await q;
    if (error) throw new Error(dupMsg(error.message, `Ya hay equivalencias con el texto "${nuevo}" para alguno de estos productos. Borrá la repetida y volvé a intentar.`));
    refresh();
    return { ok: true, message: "Texto actualizado." };
  } catch (e) {
    return fail(e);
  }
}

/** Cambia el producto de una equivalencia puntual. */
export async function changeEquivalenceProductAction(_: EqState, fd: FormData): Promise<EqState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const [id] = await productIds(supabase, m.workspaceId, str(fd, "codigo"));
    const { error } = await supabase
      .from("product_equivalences")
      .update({ product_id: id, confirmaciones: 1, correcciones: 0, ultima_vez: new Date().toISOString() })
      .eq("id", uuid.parse(str(fd, "id")))
      .eq("workspace_id", m.workspaceId);
    if (error) throw new Error(dupMsg(error.message, "Ese producto ya está asociado a este texto."));
    refresh();
    return { ok: true, message: "Producto cambiado." };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteEquivalence(_: EqState, fd: FormData): Promise<EqState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const { error } = await supabase.from("product_equivalences").delete().eq("id", uuid.parse(str(fd, "id"))).eq("workspace_id", m.workspaceId);
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, message: "Equivalencia borrada." };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------------------
// Reglas del rubro
// ---------------------------------------------------------------------------
export async function ruleAction(_: EqState, fd: FormData): Promise<EqState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const op = str(fd, "op");
    const regla = str(fd, "regla");
    const categoria = str(fd, "categoria") || null;
    if (op === "add") {
      if (regla.length < 5) return { ok: false, message: "Escribí la regla." };
      const { error } = await supabase
        .from("pricing_knowledge")
        .insert({ workspace_id: m.workspaceId, regla, categoria, estado: "vigente", autor: m.id, aceptada_por: m.id, aceptada_at: new Date().toISOString() });
      if (error) throw new Error(error.message);
      refresh();
      return { ok: true, message: "Regla agregada." };
    }
    const id = uuid.parse(str(fd, "id"));
    const base = supabase.from("pricing_knowledge");
    let res;
    if (op === "edit") {
      if (regla.length < 5) return { ok: false, message: "Escribí la regla." };
      const { data: cur } = await supabase.from("pricing_knowledge").select("version").eq("id", id).eq("workspace_id", m.workspaceId).maybeSingle();
      res = await base.update({ regla, categoria, version: Number(cur?.version ?? 1) + 1 }).eq("id", id).eq("workspace_id", m.workspaceId);
    } else if (op === "accept" || op === "restore") {
      res = await base.update({ estado: "vigente", aceptada_por: m.id, aceptada_at: new Date().toISOString() }).eq("id", id).eq("workspace_id", m.workspaceId);
    } else if (op === "archive") {
      res = await base.update({ estado: "archivada" }).eq("id", id).eq("workspace_id", m.workspaceId);
    } else if (op === "delete") {
      res = await base.delete().eq("id", id).eq("workspace_id", m.workspaceId);
    } else {
      return { ok: false, message: "Operación inválida" };
    }
    if (res.error) throw new Error(res.error.message);
    refresh();
    return { ok: true, message: "Reglas actualizadas." };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------------------
// Kits / combos
// ---------------------------------------------------------------------------
export type Result<T> = { ok: true; data: T } | { ok: false; message: string };
export type ProductoLite = { product_id: string; codigo: string; descripcion: string; marca: string | null };

export async function buscarProductosAction(texto: string): Promise<Result<ProductoLite[]>> {
  try {
    const m = await requireRole(["admin"]);
    const q = z.string().trim().min(2).max(120).parse(texto);
    const ps = await new SupabaseStockProvider(await createClient(), m.workspaceId).buscar(q, { limit: 15 });
    return { ok: true, data: ps.map((p) => ({ product_id: p.id, codigo: p.codigo, descripcion: p.descripcion, marca: p.marca })) };
  } catch (e) {
    return { ok: false, message: fail(e)!.message };
  }
}

const kitSchema = z.object({
  id: z.uuid().nullable(),
  nombre: z.string().trim().min(1, "Poné un nombre al kit").max(200),
  disparador_texto: z.string().trim().max(200).nullable(),
  disparador_product_id: z.uuid().nullable(),
  activo: z.boolean(),
  notas: z.string().trim().max(1000).nullable(),
  items: z
    .array(z.object({ product_id: z.uuid(), cantidad: z.number().positive().max(100000), nota: z.string().trim().max(300).nullable() }))
    .min(1, "Agregá al menos un producto adicional")
    .max(50),
});
export type KitInput = z.infer<typeof kitSchema>;

export async function saveKitAction(input: KitInput): Promise<Result<{ id: string }>> {
  try {
    const m = await requireRole(["admin"]);
    const k = kitSchema.parse(input);
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("save_kit", {
      p_workspace: m.workspaceId,
      p_id: k.id,
      p_nombre: k.nombre,
      p_disparador_texto: k.disparador_texto,
      p_disparador_product_id: k.disparador_product_id,
      p_activo: k.activo,
      p_items: k.items,
      p_notas: k.notas,
    });
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, data: { id: data as string } };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Datos inválidos" };
    return { ok: false, message: fail(e)!.message };
  }
}

export async function kitAction(_: EqState, fd: FormData): Promise<EqState> {
  try {
    const m = await requireRole(["admin"]);
    const supabase = await createClient();
    const id = uuid.parse(str(fd, "id"));
    const op = str(fd, "op");
    const q = supabase.from("product_kits");
    const res =
      op === "delete"
        ? await q.delete().eq("id", id).eq("workspace_id", m.workspaceId)
        : op === "activar" || op === "desactivar"
          ? await q.update({ activo: op === "activar" }).eq("id", id).eq("workspace_id", m.workspaceId)
          : null;
    if (!res) return { ok: false, message: "Operación inválida" };
    if (res.error) throw new Error(res.error.message);
    refresh();
    return { ok: true, message: op === "delete" ? "Kit borrado." : "Kit actualizado." };
  } catch (e) {
    return fail(e);
  }
}
