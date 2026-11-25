/**
 * Importa el catálogo (stock + costos) desde un CSV exportado del ERP.
 *
 *   npm run catalog:import -- ruta/al/archivo.csv [--workspace principal]
 *
 * Columnas reconocidas (alias en src/lib/catalog/csv.ts): codigo, descripcion,
 * marca, categoria/rubro, unidad, multiplo, stock/existencia, costo, activo.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { mapCatalogCsv } from "../src/lib/catalog/csv";
import { adminClient, parseArgs } from "./_env";

const BATCH = 500;

async function main() {
  const { positional, flags } = parseArgs();
  const file = positional[0];
  if (!file) {
    console.error("Uso: npm run catalog:import -- <archivo.csv> [--workspace slug]");
    process.exit(1);
  }
  const { rows, errores, columnas } = mapCatalogCsv(readFileSync(file, "utf8"));
  console.log("Columnas detectadas:", columnas);
  if (errores.length) console.warn(`${errores.length} filas con errores (primeras 10):`, errores.slice(0, 10));
  if (!rows.length) process.exit(1);

  const supabase = adminClient();
  const q = supabase.from("workspaces").select("id, slug");
  const { data: wss, error } = typeof flags.workspace === "string" ? await q.eq("slug", flags.workspace) : await q;
  if (error) throw error;
  if (wss?.length !== 1) throw new Error("Indicá --workspace (hay 0 o varios workspaces)");

  let ok = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const { data, error: rpcErr } = await supabase.rpc("import_products", {
      p_workspace: wss[0].id,
      p_rows: chunk,
      p_archivo: basename(file),
    });
    if (rpcErr) throw rpcErr;
    ok += (data as { filas_ok: number }[])[0]?.filas_ok ?? 0;
    console.log(`  ${Math.min(i + BATCH, rows.length)}/${rows.length}`);
  }
  console.log(`✓ ${ok} productos importados/actualizados`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
