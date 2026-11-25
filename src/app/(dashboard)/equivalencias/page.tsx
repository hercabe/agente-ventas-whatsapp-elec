import { Suspense } from "react";
import Form from "next/form";
import { getMembership } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { ActionForm, inputCls } from "@/components/action-form";
import { Badge, Card } from "@/components/ui";
import { deleteEquivalence, ruleAction } from "./actions";

export default function EquivalenciasPage({ searchParams }: PageProps<"/equivalencias">) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Aprendizaje</h1>
        <p className="text-sm text-zinc-500">Memoria de equivalencias (texto del cliente → producto) y reglas del rubro que usa la mesa de cotización.</p>
      </div>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

type Item = { propuesto_product_id: string | null; product_id: string | null; quotes: { aprobado_at: string | null } | { aprobado_at: string | null }[] | null };

function weekKey(iso: string) {
  const d = new Date(iso);
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

async function Content({ searchParams }: { searchParams: PageProps<"/equivalencias">["searchParams"] }) {
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim() : "";
  const m = await getMembership();
  const isAdmin = m.role === "admin";
  const supabase = await createClient();

  let eqQuery = supabase
    .from("product_equivalences")
    .select("id, texto_normalizado, confirmaciones, correcciones, ultima_vez, contact_id, products(codigo, descripcion, activo, stock)")
    .eq("workspace_id", m.workspaceId)
    .order("ultima_vez", { ascending: false })
    .limit(200);
  if (query) eqQuery = eqQuery.ilike("texto_normalizado", `%${query.toLowerCase()}%`);

  const [{ data: eqs }, { data: rules }, { data: items }] = await Promise.all([
    eqQuery,
    supabase.from("pricing_knowledge").select("id, regla, categoria, estado, version, created_at").eq("workspace_id", m.workspaceId).neq("estado", "archivada").order("estado").order("created_at"),
    supabase.from("quote_items").select("propuesto_product_id, product_id, quotes!inner(aprobado_at)").eq("workspace_id", m.workspaceId).eq("es_alternativa", false).not("quotes.aprobado_at", "is", null).limit(3000),
  ]);

  // Métrica: % de renglones propuestos por Claude que se aprobaron sin cambios, por semana.
  const weeks = new Map<string, { ok: number; total: number }>();
  for (const it of (items ?? []) as Item[]) {
    const q0 = Array.isArray(it.quotes) ? it.quotes[0] : it.quotes;
    if (!q0?.aprobado_at || !it.product_id) continue;
    const k = weekKey(q0.aprobado_at);
    const w = weeks.get(k) ?? { ok: 0, total: 0 };
    w.total++;
    if (!it.propuesto_product_id || it.propuesto_product_id === it.product_id) w.ok++;
    weeks.set(k, w);
  }
  const weekRows = [...weeks.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
      <div className="flex flex-col gap-4">
        <Card title="Precisión de la IA (renglones aceptados sin cambios)">
          {weekRows.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {weekRows.map(([w, v]) => {
                const pct = Math.round((v.ok / v.total) * 100);
                return (
                  <li key={w} className="flex items-center gap-2">
                    <span className="w-24 text-xs text-zinc-500">sem. {w}</span>
                    <div className="h-2 flex-1 rounded bg-zinc-100 dark:bg-zinc-800"><div className="h-2 rounded bg-green-600" style={{ width: `${pct}%` }} /></div>
                    <span className="w-28 text-right text-xs">{pct}% ({v.ok}/{v.total})</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-zinc-500">Todavía no hay presupuestos aprobados.</p>
          )}
        </Card>

        <Card title={`Equivalencias (${eqs?.length ?? 0}${query ? ` para "${query}"` : ""})`}>
          <Form action="/equivalencias" className="mb-2 flex gap-2">
            <input name="q" defaultValue={query} placeholder="Buscar texto del cliente…" className={inputCls} />
            <button className="rounded-md border border-zinc-300 px-3 text-sm dark:border-zinc-700">Buscar</button>
          </Form>
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-zinc-500"><tr><th className="py-1">Texto del cliente</th><th>Producto</th><th>✓ / ✗</th><th>Última vez</th><th /></tr></thead>
            <tbody>
              {(eqs ?? []).map((e) => {
                const p = (Array.isArray(e.products) ? e.products[0] : e.products) as { codigo: string; descripcion: string; activo: boolean; stock: number } | null;
                return (
                  <tr key={e.id} className="border-t border-zinc-100 align-top dark:border-zinc-800">
                    <td className="py-1">“{e.texto_normalizado}” {e.contact_id && <Badge>cliente</Badge>}</td>
                    <td className="py-1">
                      <span className="font-mono text-xs">{p?.codigo}</span> {p?.descripcion}
                      {p && !p.activo && <> <Badge tone="red">inactivo</Badge></>}
                      {p && p.activo && Number(p.stock) <= 0 && <> <Badge tone="amber">sin stock</Badge></>}
                    </td>
                    <td className="py-1 text-xs"><span className="text-green-700">{e.confirmaciones}</span> / <span className="text-red-600">{e.correcciones}</span></td>
                    <td className="py-1 text-xs text-zinc-500">{formatDateTime(e.ultima_vez)}</td>
                    <td className="py-1">
                      {isAdmin && (
                        <ActionForm action={deleteEquivalence} hideSubmit>
                          <input type="hidden" name="id" value={e.id} />
                          <button className="text-xs text-red-600">Borrar</button>
                        </ActionForm>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!eqs?.length && <tr><td colSpan={5} className="py-4 text-center text-zinc-500">Se aprenden solas al aprobar presupuestos.</td></tr>}
            </tbody>
          </table>
        </Card>
      </div>

      <Card title="Reglas del rubro">
        <ul className="flex flex-col gap-2 text-sm">
          {(rules ?? []).map((r) => (
            <li key={r.id} className="rounded border border-zinc-100 p-2 dark:border-zinc-800">
              <div className="flex items-center gap-2 text-xs">
                <Badge tone={r.estado === "vigente" ? "green" : "amber"}>{r.estado}</Badge>
                {r.categoria && <span className="text-zinc-500">{r.categoria}</span>}
              </div>
              <p className="mt-1">{r.regla}</p>
              {isAdmin && (
                <ActionForm action={ruleAction} hideSubmit className="mt-1 flex gap-3">
                  <input type="hidden" name="id" value={r.id} />
                  {r.estado === "propuesta" && <button name="op" value="accept" className="text-xs text-green-700">Aceptar</button>}
                  <button name="op" value="archive" className="text-xs text-zinc-500">Archivar</button>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
        {isAdmin && (
          <ActionForm action={ruleAction} submitLabel="Agregar regla" className="mt-3 flex flex-col gap-2">
            <input type="hidden" name="op" value="add" />
            <textarea name="regla" rows={2} placeholder='Ej.: "En térmicas, por defecto marca Sica"' className={inputCls} />
            <input name="categoria" placeholder="Categoría (opcional)" className={inputCls} />
          </ActionForm>
        )}
      </Card>
    </div>
  );
}
