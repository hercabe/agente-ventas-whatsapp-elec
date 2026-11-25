import { Suspense } from "react";
import Link from "next/link";
import { getMembership } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatMoney } from "@/lib/format";
import { EstadoBadge, QUOTE_ESTADO, TIPO_CLIENTE } from "@/components/ui";

const FILTROS = [
  { key: "activos", label: "Activos", estados: ["listo_para_aprobar", "aprobado", "enviado", "en_negociacion", "aceptado", "en_cotizacion"] },
  { key: "listo_para_aprobar", label: "Para aprobar", estados: ["listo_para_aprobar"] },
  { key: "enviado", label: "Enviados", estados: ["enviado", "en_negociacion", "aceptado"] },
  { key: "cerrados", label: "Cerrados", estados: ["ganado", "perdido", "descartado"] },
] as const;

export default function PresupuestosPage({ searchParams }: PageProps<"/presupuestos">) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Presupuestos</h1>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
        <Lista searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

type Contact = { nombre: string | null; razon_social: string | null; tipo_cliente: string | null };

async function Lista({ searchParams }: { searchParams: PageProps<"/presupuestos">["searchParams"] }) {
  const { f } = await searchParams;
  const filtro = FILTROS.find((x) => x.key === f) ?? FILTROS[0];
  const m = await getMembership();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("quotes")
    .select("id, numero, revision_actual, estado, total, iva_modo, updated_at, contacts(nombre, razon_social, tipo_cliente)")
    .eq("workspace_id", m.workspaceId)
    .in("estado", filtro.estados as unknown as string[])
    .order("updated_at", { ascending: false })
    .limit(100);

  return (
    <>
      <nav className="flex gap-2 text-sm">
        {FILTROS.map((x) => (
          <Link
            key={x.key}
            href={`/presupuestos?f=${x.key}`}
            className={`rounded-md px-3 py-1 ${x.key === filtro.key ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "border border-zinc-300 dark:border-zinc-700"}`}
          >
            {x.label}
          </Link>
        ))}
      </nav>
      {error && <p className="text-sm text-red-600">{error.message}</p>}
      <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase text-zinc-500 dark:bg-zinc-900">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2">Tipo</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2">Actualizado</th>
            </tr>
          </thead>
          <tbody>
            {(data ?? []).map((q) => {
              const c = (Array.isArray(q.contacts) ? q.contacts[0] : q.contacts) as Contact | null;
              return (
                <tr key={q.id} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className="px-3 py-2">
                    <Link href={`/presupuestos/${q.id}`} className="font-medium text-green-700 hover:underline dark:text-green-500">
                      #{q.numero}
                    </Link>
                    <span className="text-xs text-zinc-500"> rev.{q.revision_actual}</span>
                  </td>
                  <td className="px-3 py-2">{c?.razon_social ?? c?.nombre ?? "—"}</td>
                  <td className="px-3 py-2">{c?.tipo_cliente ? TIPO_CLIENTE[c.tipo_cliente] : "—"}</td>
                  <td className="px-3 py-2"><EstadoBadge map={QUOTE_ESTADO} estado={q.estado} /></td>
                  <td className="px-3 py-2 text-right">{formatMoney(q.total)}</td>
                  <td className="px-3 py-2 text-xs text-zinc-500">{formatDateTime(q.updated_at)}</td>
                </tr>
              );
            })}
            {!data?.length && (
              <tr><td colSpan={6} className="px-3 py-6 text-center text-zinc-500">Sin presupuestos.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
