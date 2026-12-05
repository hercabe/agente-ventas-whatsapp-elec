import { Suspense } from "react";
import Form from "next/form";
import { getMembership, hasRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { ImportForm } from "./import-form";
import { ActionForm } from "@/components/action-form";
import { saveBrandPrefixes } from "./actions";

export default function CatalogoPage({ searchParams }: PageProps<"/catalogo">) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Catálogo</h1>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando catálogo…</p>}>
        <CatalogContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

type Row = {
  id: string;
  codigo: string;
  descripcion: string;
  marca: string | null;
  categoria: string | null;
  unidad: string;
  multiplo: number;
  stock: number;
  activo: boolean;
};

async function CatalogContent({ searchParams }: { searchParams: PageProps<"/catalogo">["searchParams"] }) {
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim() : "";
  const m = await getMembership();
  const canSeeCosts = hasRole(m, ["admin", "vendedor"]);
  const supabase = await createClient();

  const { data, error } = query
    ? await supabase.rpc("search_products", { p_workspace: m.workspaceId, p_q: query, p_limit: 50, p_solo_activos: false })
    : await supabase
        .from("products")
        .select("id, codigo, descripcion, marca, categoria, unidad, multiplo, stock, activo")
        .eq("workspace_id", m.workspaceId)
        .order("updated_at", { ascending: false })
        .limit(50);
  const rows = (data ?? []) as Row[];

  const costs = new Map<string, { costo: number; costo_actualizado_at: string }>();
  if (canSeeCosts && rows.length) {
    const { data: c } = await supabase
      .from("product_costs")
      .select("product_id, costo, costo_actualizado_at")
      .in("product_id", rows.map((r) => r.id));
    for (const r of c ?? []) costs.set(r.product_id, r);
  }

  const { count } = await supabase
    .from("products")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", m.workspaceId);

  const [{ data: ps }, { count: sinMarca }] = m.role === "admin"
    ? await Promise.all([
        supabase.from("pricing_settings").select("marca_prefijos").eq("workspace_id", m.workspaceId).maybeSingle(),
        supabase.from("products").select("id", { count: "exact", head: true }).eq("workspace_id", m.workspaceId).is("marca", null),
      ])
    : [{ data: null }, { count: 0 }];
  const prefijos = Object.entries((ps?.marca_prefijos ?? {}) as Record<string, string>).map(([k, v]) => `${k}=${v}`).join("\n");

  return (
    <>
      {m.role === "admin" && <ImportForm />}
      {m.role === "admin" && (
        <details className="rounded-lg border border-zinc-200 px-4 py-3 text-sm dark:border-zinc-800" open={Boolean(sinMarca) && !prefijos}>
          <summary className="cursor-pointer font-medium">
            Marcas por prefijo de código {sinMarca ? <span className="ml-1 text-amber-700">· {sinMarca} producto(s) sin marca</span> : null}
          </summary>
          <p className="mt-2 text-xs text-zinc-500">
            Si el archivo no trae la marca, se deduce de las primeras letras del código. Una por línea, por ejemplo <code>JEL=Jeluz</code>. El cotizador usa la marca para mostrarte las opciones de cada una.
          </p>
          <ActionForm action={saveBrandPrefixes} submitLabel="Guardar y aplicar" className="mt-2 flex flex-col gap-2">
            <textarea name="prefijos" defaultValue={prefijos} rows={4} placeholder={"JEL=Jeluz\nSIC=Sica"} className="w-full max-w-md rounded-md border border-zinc-300 px-3 py-2 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-900" />
          </ActionForm>
        </details>
      )}
      <Form action="/catalogo" className="flex gap-2">
        <input
          name="q"
          defaultValue={query}
          placeholder='Buscar: "cable 2,5 celeste", "térmica 2x20", código…'
          className="flex-1 rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        />
        <button className="rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
          Buscar
        </button>
      </Form>
      <p className="text-xs text-zinc-500">
        {count ?? 0} productos en total · mostrando {rows.length}
        {query ? ` resultados para "${query}"` : " actualizados recientemente"}
      </p>
      {error && <p className="text-sm text-red-600">{error.message}</p>}
      <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase text-zinc-500 dark:bg-zinc-900">
            <tr>
              <th className="px-3 py-2">Código</th>
              <th className="px-3 py-2">Descripción</th>
              <th className="px-3 py-2">Marca</th>
              <th className="px-3 py-2">Unidad</th>
              <th className="px-3 py-2 text-right">Stock</th>
              {canSeeCosts && <th className="px-3 py-2 text-right">Costo</th>}
              {canSeeCosts && <th className="px-3 py-2">Costo actualizado</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const c = costs.get(r.id);
              return (
                <tr key={r.id} className={`border-t border-zinc-100 dark:border-zinc-800 ${r.activo ? "" : "opacity-50"}`}>
                  <td className="px-3 py-2 font-mono text-xs">{r.codigo}</td>
                  <td className="px-3 py-2">{r.descripcion}</td>
                  <td className="px-3 py-2">{r.marca ?? "—"}</td>
                  <td className="px-3 py-2">
                    {r.unidad}
                    {Number(r.multiplo) !== 1 && ` ×${formatNumber(r.multiplo)}`}
                  </td>
                  <td className={`px-3 py-2 text-right ${Number(r.stock) <= 0 ? "text-red-600" : ""}`}>
                    {formatNumber(r.stock)}
                  </td>
                  {canSeeCosts && <td className="px-3 py-2 text-right">{formatMoney(c?.costo)}</td>}
                  {canSeeCosts && <td className="px-3 py-2 text-xs text-zinc-500">{formatDateTime(c?.costo_actualizado_at)}</td>}
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={canSeeCosts ? 7 : 5} className="px-3 py-6 text-center text-zinc-500">
                  {query ? "Sin resultados." : "Todavía no hay productos. Importá un CSV."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
