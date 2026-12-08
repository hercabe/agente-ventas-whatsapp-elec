"use server";

import { refresh } from "next/cache";
import { requireRole } from "@/lib/auth";
import { parseBrandPrefixes } from "@/lib/catalog/brands";
import { mapCatalogCsv } from "@/lib/catalog/csv";
import { createClient } from "@/lib/supabase/server";

export type ImportState =
  | { ok: true; filasOk: number; filasTotal: number; errores: { fila: number; motivo: string }[] }
  | { ok: false; error: string }
  | undefined;

const BATCH = 500;

export async function importCatalog(_: ImportState, formData: FormData): Promise<ImportState> {
  const m = await requireRole(["admin"]);
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Elegí un archivo CSV." };
  if (!/\.(csv|txt)$/i.test(file.name)) {
    return { ok: false, error: "Por ahora solo CSV. Exportá la planilla de Excel como CSV." };
  }

  const { rows, errores } = mapCatalogCsv(await file.text());
  if (!rows.length) return { ok: false, error: errores[0]?.motivo ?? "No se encontraron filas válidas." };

  // Con el cliente del usuario: la RLS exige admin también en la base.
  const supabase = await createClient();
  let filasOk = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const { data, error } = await supabase.rpc("import_products", {
      p_workspace: m.workspaceId,
      p_rows: rows.slice(i, i + BATCH),
      p_archivo: file.name,
    });
    if (error) return { ok: false, error: `Error al importar (fila ~${i + 2}): ${error.message}` };
    filasOk += (data as { filas_ok: number }[])[0]?.filas_ok ?? 0;
  }
  refresh();
  return { ok: true, filasOk, filasTotal: rows.length + errores.length, errores: errores.slice(0, 20) };
}

// --- Marcas por prefijo de código ("JEL=Jeluz") -------------------------------
export type BrandState = { ok: boolean; message: string } | undefined;

export async function saveBrandPrefixes(_: BrandState, fd: FormData): Promise<BrandState> {
  try {
    const m = await requireRole(["admin"]);
    const { map, errores } = parseBrandPrefixes(String(fd.get("prefijos") ?? ""));
    if (errores.length) return { ok: false, message: errores.join(" · ") };
    const supabase = await createClient();
    const { error } = await supabase.from("pricing_settings").update({ marca_prefijos: map }).eq("workspace_id", m.workspaceId);
    if (error) throw new Error(error.message);
    const { data: n, error: e2 } = await supabase.rpc("apply_brand_prefixes", { p_workspace: m.workspaceId });
    if (e2) throw new Error(e2.message);
    refresh();
    return { ok: true, message: `Guardado. ${n ?? 0} producto(s) sin marca la recibieron ahora; los que se importen después la toman solos.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Error inesperado" };
  }
}
