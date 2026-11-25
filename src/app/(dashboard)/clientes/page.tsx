import { Suspense } from "react";
import Link from "next/link";
import { getMembership } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, formatMoney, todayAr } from "@/lib/format";
import { normalizeSearchText } from "@/lib/text/normalize";
import { CLIENT_ESTADO, EstadoBadge, TIPO_CLIENTE, timeAgo } from "@/components/ui";

const PAGE_SIZE = 50;

const SEGUIMIENTO = {
  pendientes: "Para hoy o vencidos",
  programados: "Con seguimiento programado",
} as const;

export default function ClientesPage({ searchParams }: PageProps<"/clientes">) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Clientes</h1>
        <p className="text-sm text-zinc-500">
          El estado se calcula solo con los pedidos, presupuestos y mensajes. Si lo cambiás a mano, ese valor queda hasta que pase algo nuevo con el cliente.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
        <Lista searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

type Params = Awaited<PageProps<"/clientes">["searchParams"]>;
const str = (v: Params[string]) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/** Texto de búsqueda normalizado igual que search_text (si parece un teléfono, solo dígitos). */
function searchPattern(raw: string): string | null {
  if (!raw) return null;
  const text = /^[\d\s+()-]+$/.test(raw) ? raw.replace(/[^\d]/g, "") : normalizeSearchText(raw);
  if (!text) return null;
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

async function Lista({ searchParams }: { searchParams: PageProps<"/clientes">["searchParams"] }) {
  const sp = await searchParams;
  const q = str(sp.q);
  const estado = str(sp.estado);
  const tipo = str(sp.tipo);
  const seg = str(sp.seg);
  const page = Math.max(1, Number(str(sp.p)) || 1);
  const m = await getMembership();
  const supabase = await createClient();
  const hoy = todayAr();
  const pattern = searchPattern(q);

  let query = supabase
    .from("client_overview")
    .select(
      "id, nombre, razon_social, profile_name, phone_e164, tipo_cliente, estado, estado_es_manual, quote_id, quote_numero, quote_total, ultima_actividad_at, proximo_seguimiento, seguimiento_nota",
      { count: "exact" },
    )
    .eq("workspace_id", m.workspaceId);
  if (pattern) query = query.ilike("search_text", pattern);
  if (estado && estado in CLIENT_ESTADO) query = query.eq("estado", estado);
  if (tipo && tipo in TIPO_CLIENTE) query = query.eq("tipo_cliente", tipo);
  if (seg === "pendientes") query = query.lte("proximo_seguimiento", hoy);
  if (seg === "programados") query = query.not("proximo_seguimiento", "is", null);
  query = seg
    ? query.order("proximo_seguimiento", { ascending: true }).order("ultima_actividad_at", { ascending: false })
    : query.order("ultima_actividad_at", { ascending: false });

  const [{ data, count, error }, { data: estados }, { count: pendientes }] = await Promise.all([
    query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
    supabase.from("client_overview").select("estado").eq("workspace_id", m.workspaceId).limit(10000),
    supabase.from("client_overview").select("id", { count: "exact", head: true }).eq("workspace_id", m.workspaceId).lte("proximo_seguimiento", hoy),
  ]);

  const porEstado = new Map<string, number>();
  for (const r of estados ?? []) porEstado.set(r.estado, (porEstado.get(r.estado) ?? 0) + 1);
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const href = (patch: Record<string, string | number | null>) => {
    const u = new URLSearchParams();
    const cur: Record<string, string> = { q, estado, tipo, seg };
    for (const [k, v] of Object.entries({ ...cur, ...patch })) if (v !== null && v !== "" && !(k === "p" && v === 1)) u.set(k, String(v));
    const s = u.toString();
    return s ? `/clientes?${s}` : "/clientes";
  };

  return (
    <>
      <nav className="flex flex-wrap gap-2 text-sm">
        <Link href={href({ estado: null, p: null })} className={chip(!estado)}>
          Todos <span className="opacity-60">{estados?.length ?? 0}</span>
        </Link>
        {Object.entries(CLIENT_ESTADO)
          .filter(([k]) => porEstado.get(k))
          .map(([k, v]) => (
            <Link key={k} href={href({ estado: k, p: null })} className={chip(estado === k)}>
              {v.label} <span className="opacity-60">{porEstado.get(k)}</span>
            </Link>
          ))}
        {Boolean(pendientes) && (
          <Link href={href({ seg: "pendientes", p: null })} className={`${chip(seg === "pendientes")} border-red-300 text-red-700 dark:border-red-800 dark:text-red-400`}>
            Seguimientos para hoy / vencidos <span className="opacity-60">{pendientes}</span>
          </Link>
        )}
      </nav>

      <form action="/clientes" className="flex flex-wrap items-end gap-2 text-sm">
        <input
          name="q"
          defaultValue={q}
          placeholder="Buscar por nombre, razón social, teléfono o CUIT"
          className="min-w-64 flex-1 rounded-md border border-zinc-300 px-3 py-1.5 dark:border-zinc-700 dark:bg-zinc-900"
        />
        <select name="estado" defaultValue={estado} className={selectCls}>
          <option value="">Todos los estados</option>
          {Object.entries(CLIENT_ESTADO).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <select name="tipo" defaultValue={tipo} className={selectCls}>
          <option value="">Todos los tipos</option>
          {Object.entries(TIPO_CLIENTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select name="seg" defaultValue={seg} className={selectCls}>
          <option value="">Seguimiento: todos</option>
          {Object.entries(SEGUIMIENTO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="rounded-md bg-zinc-900 px-3 py-1.5 text-white dark:bg-zinc-100 dark:text-zinc-900">Filtrar</button>
        {(q || estado || tipo || seg) && <Link href="/clientes" className="px-2 py-1.5 text-zinc-500 hover:underline">Limpiar</Link>}
      </form>

      {error && <p className="text-sm text-red-600">{error.message}</p>}
      <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase text-zinc-500 dark:bg-zinc-900">
            <tr>
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2">Tipo</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2">Último presupuesto</th>
              <th className="px-3 py-2">Última actividad</th>
              <th className="px-3 py-2">Próximo seguimiento</th>
            </tr>
          </thead>
          <tbody>
            {(data ?? []).map((c) => {
              const vencido = c.proximo_seguimiento && c.proximo_seguimiento <= hoy;
              return (
                <tr key={c.id} className="border-t border-zinc-100 align-top dark:border-zinc-800">
                  <td className="px-3 py-2">
                    <Link href={`/clientes/${c.id}`} className="font-medium text-green-700 hover:underline dark:text-green-500">
                      {c.razon_social ?? c.nombre ?? c.profile_name ?? "Sin nombre"}
                    </Link>
                    <div className="text-xs text-zinc-500">
                      {c.razon_social && c.nombre ? `${c.nombre} · ` : ""}
                      {c.phone_e164}
                    </div>
                  </td>
                  <td className="px-3 py-2">{c.tipo_cliente ? TIPO_CLIENTE[c.tipo_cliente] : "—"}</td>
                  <td className="px-3 py-2">
                    <EstadoBadge map={CLIENT_ESTADO} estado={c.estado} />
                    {c.estado_es_manual && <span className="ml-1 text-xs text-zinc-500" title="Estado puesto a mano">✎</span>}
                  </td>
                  <td className="px-3 py-2">
                    {c.quote_id ? (
                      <Link href={`/presupuestos/${c.quote_id}`} className="hover:underline">
                        #{c.quote_numero} · {formatMoney(c.quote_total)}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs text-zinc-500">{timeAgo(c.ultima_actividad_at)}</td>
                  <td className="px-3 py-2 text-xs">
                    {c.proximo_seguimiento ? (
                      <>
                        <span className={vencido ? "font-medium text-red-600" : ""}>{formatDate(c.proximo_seguimiento)}</span>
                        {c.seguimiento_nota && <div className="line-clamp-1 max-w-56 text-zinc-500">{c.seguimiento_nota}</div>}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
            {!data?.length && (
              <tr><td colSpan={6} className="px-3 py-6 text-center text-zinc-500">Sin clientes para estos filtros.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-between text-sm text-zinc-500">
          <span>{total} clientes · página {page} de {pages}</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={href({ p: page - 1 })} className={chip(false)}>← Anterior</Link>}
            {page < pages && <Link href={href({ p: page + 1 })} className={chip(false)}>Siguiente →</Link>}
          </div>
        </div>
      )}
    </>
  );
}

const selectCls = "rounded-md border border-zinc-300 px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900";
const chip = (active: boolean) =>
  `rounded-md px-3 py-1 ${active ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "border border-zinc-300 dark:border-zinc-700"}`;
