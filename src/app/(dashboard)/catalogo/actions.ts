"use server";

import { refresh } from "next/cache";
import { requireRole } from "@/lib/auth";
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
