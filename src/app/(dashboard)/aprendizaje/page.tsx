import { Suspense } from "react";
import Form from "next/form";
import Link from "next/link";
import { getMembership } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { ActionForm, inputCls } from "@/components/action-form";
import { Badge, Card } from "@/components/ui";
import {
  addEquivalenceAction,
  changeEquivalenceProductAction,
  deleteEquivalence,
  kitAction,
  renameEquivalenceAction,
  ruleAction,
} from "./actions";
import { KitEditor, type KitInicial } from "./kit-editor";

const TABS = {
  equivalencias: "Equivalencias",
  reglas: "Reglas del rubro",
  kits: "Kits / combos",
} as const;
type Tab = keyof typeof TABS;

export default function AprendizajePage({ searchParams }: PageProps<"/aprendizaje">) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Aprendizaje técnico</h1>
        <p className="text-sm text-zinc-500">Lo que el cotizador sabe del rubro: qué productos corresponden a cada pedido, las reglas del negocio y qué adicionales ofrecer.</p>
      </div>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/aprendizaje">["searchParams"] }) {
  const sp = await searchParams;
  const tab: Tab = typeof sp.tab === "string" && sp.tab in TABS ? (sp.tab as Tab) : "equivalencias";
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const m = await getMembership();
  const isAdmin = m.role === "admin";

  return (
    <>
      <nav className="flex gap-1 border-b border-zinc-200 dark:border-zinc-800">
        {(Object.entries(TABS) as [Tab, string][]).map(([k, label]) => (
          <Link
            key={k}
            href={k === "equivalencias" ? "/aprendizaje" : `/aprendizaje?tab=${k}`}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === k ? "border-green-600 font-medium text-zinc-950 dark:text-zinc-50" : "border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      {!isAdmin && <p className="text-xs text-zinc-500">Solo un admin puede agregar, editar o borrar.</p>}
      {tab === "equivalencias" && <Equivalencias workspaceId={m.workspaceId} isAdmin={isAdmin} query={q} />}
      {tab === "reglas" && <Reglas workspaceId={m.workspaceId} isAdmin={isAdmin} />}
      {tab === "kits" && <Kits workspaceId={m.workspaceId} isAdmin={isAdmin} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Equivalencias
// ---------------------------------------------------------------------------
type Item = { propuesto_product_id: string | null; product_id: string | null; quotes: { aprobado_at: string | null } | { aprobado_at: string | null }[] | null };
type Prod = { codigo: string; descripcion: string; marca: string | null; activo: boolean; stock: number };
type EqRow = { id: string; texto_normalizado: string; confirmaciones: number; correcciones: number; ultima_vez: string; contact_id: string | null; products: Prod | Prod[] | null; contacts: { nombre: string | null; razon_social: string | null } | { nombre: string | null; razon_social: string | null }[] | null };
const one = <T,>(x: T | T[] | null): T | null => (Array.isArray(x) ? (x[0] ?? null) : x);

function weekKey(iso: string) {
  const d = new Date(iso);
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

async function Equivalencias({ workspaceId, isAdmin, query }: { workspaceId: string; isAdmin: boolean; query: string }) {
  const supabase = await createClient();
  let eqQuery = supabase
    .from("product_equivalences")
    .select("id, texto_normalizado, confirmaciones, correcciones, ultima_vez, contact_id, products(codigo, descripcion, marca, activo, stock), contacts(nombre, razon_social)")
    .eq("workspace_id", workspaceId)
    .order("ultima_vez", { ascending: false })
    .limit(1000);
  if (query) eqQuery = eqQuery.ilike("texto_normalizado", `%${query.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);

  const [{ data: eqs }, { data: items }] = await Promise.all([
    eqQuery,
    supabase.from("quote_items").select("propuesto_product_id, product_id, quotes!inner(aprobado_at)").eq("workspace_id", workspaceId).eq("es_alternativa", false).not("quotes.aprobado_at", "is", null).limit(3000),
  ]);

  // Agrupado por texto (y alcance: general o de un cliente): un texto puede tener varios productos.
  const groups = new Map<string, { texto: string; contactId: string | null; cliente: string | null; rows: EqRow[] }>();
  for (const e of (eqs ?? []) as EqRow[]) {
    const key = `${e.texto_normalizado}|${e.contact_id ?? ""}`;
    const c = one(e.contacts);
    const g = groups.get(key) ?? { texto: e.texto_normalizado, contactId: e.contact_id, cliente: c ? (c.razon_social ?? c.nombre) : null, rows: [] };
    g.rows.push(e);
    groups.set(key, g);
  }

  // Métrica: % de renglones propuestos por la IA que se aprobaron sin cambios, por semana.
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
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <Card title={`Equivalencias (${groups.size} textos${query ? ` para "${query}"` : ""})`}>
        <p className="mb-2 text-xs text-zinc-500">
          Texto del cliente → uno o varios productos. Con varios (p. ej. bastidores de distintas marcas), el cotizador te los muestra todos como opciones para elegir. Se aprenden solas al aprobar presupuestos.
        </p>
        <Form action="/aprendizaje" className="mb-3 flex gap-2">
          <input name="q" defaultValue={query} placeholder="Buscar texto del cliente…" className={inputCls} />
          <button className="rounded-md border border-zinc-300 px-3 text-sm dark:border-zinc-700">Buscar</button>
        </Form>
        <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
          {[...groups.values()].map((g) => (
            <li key={`${g.texto}|${g.contactId}`} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">“{g.texto}”</span>
                {g.contactId && <Badge>solo {g.cliente ?? "un cliente"}</Badge>}
                <span className="text-xs text-zinc-500">{g.rows.length} producto{g.rows.length === 1 ? "" : "s"}</span>
                {isAdmin && (
                  <details className="ml-auto text-xs">
                    <summary className="cursor-pointer text-green-700 dark:text-green-500">editar texto / agregar producto</summary>
                    <div className="mt-2 flex flex-col gap-2">
                      <ActionForm action={renameEquivalenceAction} submitLabel="Cambiar texto" className="flex flex-col gap-2">
                        <input type="hidden" name="viejo" value={g.texto} />
                        <input type="hidden" name="contact_id" value={g.contactId ?? ""} />
                        <input name="texto" defaultValue={g.texto} className={inputCls} />
                      </ActionForm>
                      {!g.contactId && (
                        <ActionForm action={addEquivalenceAction} submitLabel="Agregar producto(s)" className="flex flex-col gap-2">
                          <input type="hidden" name="texto" value={g.texto} />
                          <input name="codigos" placeholder="Código(s), separados por coma" className={inputCls} />
                        </ActionForm>
                      )}
                    </div>
                  </details>
                )}
              </div>
              <ul className="mt-1 flex flex-col gap-1 pl-3 text-sm">
                {g.rows.map((e) => {
                  const p = one(e.products);
                  return (
                    <li key={e.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs">{p?.codigo}</span>
                      <span className="font-medium">{p?.marca ?? "Sin marca"}</span>
                      <span className="min-w-0 flex-1 truncate">{p?.descripcion}</span>
                      {p && !p.activo && <Badge tone="red">inactivo</Badge>}
                      {p && p.activo && Number(p.stock) <= 0 && <Badge tone="amber">sin stock</Badge>}
                      <span className="text-xs" title="Confirmaciones / correcciones">
                        <span className="text-green-700">{e.confirmaciones}</span> / <span className="text-red-600">{e.correcciones}</span>
                      </span>
                      <span className="text-xs text-zinc-500">{formatDateTime(e.ultima_vez)}</span>
                      {isAdmin && (
                        <>
                          <details className="text-xs">
                            <summary className="cursor-pointer text-zinc-500">cambiar</summary>
                            <ActionForm action={changeEquivalenceProductAction} submitLabel="Cambiar producto" className="mt-1 flex flex-col gap-1">
                              <input type="hidden" name="id" value={e.id} />
                              <input name="codigo" placeholder="Nuevo código" className={inputCls} />
                            </ActionForm>
                          </details>
                          <ActionForm action={deleteEquivalence} hideSubmit>
                            <input type="hidden" name="id" value={e.id} />
                            <button className="text-xs text-red-600">Borrar</button>
                          </ActionForm>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {!groups.size && <li className="py-4 text-center text-sm text-zinc-500">{query ? "Sin resultados." : "Se aprenden solas al aprobar presupuestos, o agregalas a mano."}</li>}
        </ul>
      </Card>

      <div className="flex flex-col gap-4">
        {isAdmin && (
          <Card title="Nueva equivalencia">
            <ActionForm action={addEquivalenceAction} submitLabel="Agregar" className="flex flex-col gap-2">
              <input name="texto" placeholder='Texto del cliente, ej.: "bastidores"' className={inputCls} />
              <textarea name="codigos" rows={2} placeholder="Uno o varios códigos (ej.: JEL15080, SIC680001)" className={inputCls} />
              <p className="text-xs text-zinc-500">Si el texto ya existe, los productos se suman a ese texto.</p>
            </ActionForm>
          </Card>
        )}
        <Card title="Precisión de la IA (renglones aceptados sin cambios)">
          {weekRows.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {weekRows.map(([w, v]) => {
                const pct = Math.round((v.ok / v.total) * 100);
                return (
                  <li key={w} className="flex items-center gap-2">
                    <span className="w-24 text-xs text-zinc-500">sem. {w}</span>
                    <div className="h-2 flex-1 rounded bg-zinc-100 dark:bg-zinc-800"><div className="h-2 rounded bg-green-600" style={{ width: `${pct}%` }} /></div>
                    <span className="w-24 text-right text-xs">{pct}% ({v.ok}/{v.total})</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-zinc-500">Todavía no hay presupuestos aprobados.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reglas del rubro
// ---------------------------------------------------------------------------
type ReglaRow = { id: string; regla: string; categoria: string | null; estado: string; version: number };

function Regla({ r, isAdmin }: { r: ReglaRow; isAdmin: boolean }) {
  return (
    <li className="rounded border border-zinc-100 p-2 dark:border-zinc-800">
      <div className="flex items-center gap-2 text-xs">
        <Badge tone={r.estado === "vigente" ? "green" : r.estado === "propuesta" ? "amber" : "zinc"}>{r.estado}</Badge>
        {r.categoria && <span className="text-zinc-500">{r.categoria}</span>}
        {r.version > 1 && <span className="text-zinc-400">v{r.version}</span>}
      </div>
      <p className="mt-1">{r.regla}</p>
      {isAdmin && (
        <div className="mt-1 flex flex-wrap items-start gap-3">
          <ActionForm action={ruleAction} hideSubmit className="flex gap-3">
            <input type="hidden" name="id" value={r.id} />
            {r.estado === "propuesta" && <button name="op" value="accept" className="text-xs text-green-700">Aceptar</button>}
            {r.estado === "archivada" ? (
              <button name="op" value="restore" className="text-xs text-green-700">Restaurar</button>
            ) : (
              <button name="op" value="archive" className="text-xs text-zinc-500">Archivar</button>
            )}
            <button name="op" value="delete" className="text-xs text-red-600">Borrar</button>
          </ActionForm>
          <details className="flex-1 text-xs">
            <summary className="cursor-pointer text-zinc-500">Editar</summary>
            <ActionForm action={ruleAction} submitLabel="Guardar cambios" className="mt-1 flex flex-col gap-2">
              <input type="hidden" name="op" value="edit" />
              <input type="hidden" name="id" value={r.id} />
              <textarea name="regla" rows={2} defaultValue={r.regla} className={inputCls} />
              <input name="categoria" defaultValue={r.categoria ?? ""} placeholder="Categoría (opcional)" className={inputCls} />
            </ActionForm>
          </details>
        </div>
      )}
    </li>
  );
}

async function Reglas({ workspaceId, isAdmin }: { workspaceId: string; isAdmin: boolean }) {
  const supabase = await createClient();
  const { data: rules } = await supabase.from("pricing_knowledge").select("id, regla, categoria, estado, version, created_at").eq("workspace_id", workspaceId).order("estado").order("categoria", { nullsFirst: true }).order("created_at");
  const activas = (rules ?? []).filter((r) => r.estado !== "archivada");
  const archivadas = (rules ?? []).filter((r) => r.estado === "archivada");

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <Card title={`Reglas del rubro (${activas.length})`}>
        <p className="mb-2 text-xs text-zinc-500">Criterios que la IA del cotizador sigue siempre. Las “propuestas” las sugiere la IA desde el chat y no se usan hasta que las aceptes.</p>
        <ul className="flex flex-col gap-2 text-sm">
          {activas.map((r) => <Regla key={r.id} r={r} isAdmin={isAdmin} />)}
          {!activas.length && <li className="py-4 text-center text-zinc-500">Todavía no hay reglas.</li>}
        </ul>
        {archivadas.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-zinc-500">Archivadas ({archivadas.length})</summary>
            <ul className="mt-2 flex flex-col gap-2">{archivadas.map((r) => <Regla key={r.id} r={r} isAdmin={isAdmin} />)}</ul>
          </details>
        )}
      </Card>
      {isAdmin && (
        <Card title="Nueva regla">
          <ActionForm action={ruleAction} submitLabel="Agregar regla" className="flex flex-col gap-2">
            <input type="hidden" name="op" value="add" />
            <textarea name="regla" rows={3} placeholder='Ej.: "En térmicas, por defecto marca Sica"' className={inputCls} />
            <input name="categoria" placeholder="Categoría (opcional)" className={inputCls} />
          </ActionForm>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Kits / combos
// ---------------------------------------------------------------------------
type KP = { id: string; codigo: string; descripcion: string; marca: string | null };
type KitRow = {
  id: string;
  nombre: string;
  disparador_texto: string | null;
  activo: boolean;
  origen: "manual" | "aprendido";
  usos: number;
  ultima_vez: string | null;
  notas: string | null;
  disparador: KP | KP[] | null;
  product_kit_items: { cantidad: number | string; nota: string | null; orden: number; products: KP | KP[] | null }[];
};

async function Kits({ workspaceId, isAdmin }: { workspaceId: string; isAdmin: boolean }) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("product_kits")
    .select(
      "id, nombre, disparador_texto, activo, origen, usos, ultima_vez, notas, disparador:products!product_kits_disparador_product_id_fkey(id, codigo, descripcion, marca), product_kit_items(cantidad, nota, orden, products(id, codigo, descripcion, marca))",
    )
    .eq("workspace_id", workspaceId)
    .order("activo", { ascending: false })
    .order("usos", { ascending: false })
    .order("nombre");
  const kits = (data ?? []) as unknown as KitRow[];

  const toInicial = (k: KitRow): KitInicial => {
    const d = one(k.disparador);
    return {
      id: k.id,
      nombre: k.nombre,
      disparador_texto: k.disparador_texto,
      disparador: d ? { product_id: d.id, codigo: d.codigo, descripcion: d.descripcion, marca: d.marca } : null,
      activo: k.activo,
      notas: k.notas,
      items: [...k.product_kit_items]
        .sort((a, b) => a.orden - b.orden)
        .flatMap((it) => {
          const p = one(it.products);
          return p ? [{ product_id: p.id, codigo: p.codigo, descripcion: p.descripcion, marca: p.marca, cantidad: Number(it.cantidad), nota: it.nota }] : [];
        }),
    };
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-zinc-500">
        Si el cliente pide un producto, el cotizador te sugiere los adicionales del kit (p. ej. lámpara → portalámpara) para que los tildes. Cuando agregás un adicional a mano en el cotizador, se aprende acá como kit “aprendido”.
      </p>
      {error && <p className="text-sm text-red-600">{error.message}</p>}
      {isAdmin && (
        <div>
          <KitEditor initial={null} />
        </div>
      )}
      <ul className="grid gap-3 lg:grid-cols-2">
        {kits.map((k) => {
          const ini = toInicial(k);
          return (
            <li key={k.id} className={`rounded-lg border p-3 text-sm ${k.activo ? "border-zinc-200 dark:border-zinc-800" : "border-dashed border-zinc-300 opacity-70 dark:border-zinc-700"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{k.nombre}</span>
                <Badge tone={k.origen === "aprendido" ? "blue" : "zinc"}>{k.origen}</Badge>
                {!k.activo && <Badge tone="amber">inactivo</Badge>}
                <span className="text-xs text-zinc-500">usado {k.usos}×{k.ultima_vez ? ` · ${formatDateTime(k.ultima_vez)}` : ""}</span>
              </div>
              <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                Se sugiere cuando{" "}
                {[
                  ini.disparador_texto ? <>el pedido dice “{ini.disparador_texto}”</> : null,
                  ini.disparador ? (
                    <>
                      aparece <span className="font-mono">{ini.disparador.codigo}</span> {ini.disparador.descripcion}
                    </>
                  ) : null,
                ]
                  .filter(Boolean)
                  .map((x, i) => (
                    <span key={i}>
                      {i > 0 && " o "}
                      {x}
                    </span>
                  ))}
              </p>
              <ul className="mt-2 flex flex-col gap-0.5">
                {ini.items.map((it) => (
                  <li key={it.product_id}>
                    ＋ {it.cantidad} × <span className="font-mono text-xs">{it.codigo}</span> · <span className="font-medium">{it.marca ?? "Sin marca"}</span> · {it.descripcion}
                    {it.nota && <span className="text-xs text-zinc-500"> · {it.nota}</span>}
                  </li>
                ))}
              </ul>
              {k.notas && <p className="mt-1 text-xs text-zinc-500">{k.notas}</p>}
              {isAdmin && (
                <div className="mt-2 flex flex-col gap-2">
                  <div className="flex items-center gap-3">
                    <KitEditor initial={ini} />
                    <ActionForm action={kitAction} hideSubmit className="flex gap-3">
                      <input type="hidden" name="id" value={k.id} />
                      <button name="op" value={k.activo ? "desactivar" : "activar"} className="text-xs text-zinc-500">
                        {k.activo ? "Desactivar" : "Activar"}
                      </button>
                      <button name="op" value="delete" className="text-xs text-red-600">
                        Borrar
                      </button>
                    </ActionForm>
                  </div>
                </div>
              )}
            </li>
          );
        })}
        {!kits.length && <li className="text-sm text-zinc-500">Todavía no hay kits. Creá uno o agregá un adicional desde el cotizador.</li>}
      </ul>
    </div>
  );
}
