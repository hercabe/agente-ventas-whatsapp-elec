import { Suspense } from "react";
import Link from "next/link";
import { getMembership } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatMoney } from "@/lib/format";
import { Badge, Card, EstadoBadge, REQUEST_ESTADO, TIPO_CLIENTE, timeAgo } from "@/components/ui";

export default function PedidosPage() {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Pedidos</h1>
        <p className="text-sm text-zinc-500">
          Los pedidos se cotizan en Claude Code con <code className="font-mono">/cotizar</code>; los listos se aprueban acá.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
        <PedidosContent />
      </Suspense>
    </div>
  );
}

type Contact = { nombre: string | null; razon_social: string | null; tipo_cliente: string | null };
const one = <T,>(x: T | T[] | null): T | null => (Array.isArray(x) ? (x[0] ?? null) : x);

async function PedidosContent() {
  const m = await getMembership();
  const supabase = await createClient();

  const [{ data: requests }, { data: listos }] = await Promise.all([
    supabase
      .from("quote_requests")
      .select("id, estado, renglones, recibido_at, indicaciones_cambio, tomado_at, contacts(nombre, razon_social, tipo_cliente)")
      .eq("workspace_id", m.workspaceId)
      .in("estado", ["pendiente_cotizar", "en_cotizacion"])
      .order("recibido_at", { ascending: true }),
    supabase
      .from("quotes")
      .select("id, numero, revision_actual, total, updated_at, iva_modo, contacts(nombre, razon_social, tipo_cliente)")
      .eq("workspace_id", m.workspaceId)
      .eq("estado", "listo_para_aprobar")
      .order("updated_at", { ascending: true }),
  ]);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={`Por cotizar (${requests?.length ?? 0})`}>
        <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
          {(requests ?? []).map((r) => {
            const c = one(r.contacts as Contact | Contact[] | null);
            const renglones = r.renglones as { texto_cliente: string }[];
            return (
              <li key={r.id} className="flex flex-col gap-1 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{c?.razon_social ?? c?.nombre ?? "Sin nombre"}</span>
                  <EstadoBadge map={REQUEST_ESTADO} estado={r.estado} />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                  {c?.tipo_cliente && <Badge>{TIPO_CLIENTE[c.tipo_cliente]}</Badge>}
                  <span>{renglones.length} renglones</span>
                  <span>· recibido {timeAgo(r.recibido_at)}</span>
                  {r.indicaciones_cambio && <Badge tone="violet">Con cambios pedidos</Badge>}
                </div>
                <p className="line-clamp-2 text-sm text-zinc-600 dark:text-zinc-400">
                  {renglones.map((x) => x.texto_cliente).join(" · ")}
                </p>
                <code className="text-xs text-zinc-400">/cotizar {r.id}</code>
              </li>
            );
          })}
          {!requests?.length && <li className="py-4 text-sm text-zinc-500">No hay pedidos pendientes.</li>}
        </ul>
      </Card>

      <Card title={`Listos para aprobar (${listos?.length ?? 0})`}>
        <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
          {(listos ?? []).map((q) => {
            const c = one(q.contacts as Contact | Contact[] | null);
            return (
              <li key={q.id}>
                <Link href={`/presupuestos/${q.id}`} className="flex items-center justify-between gap-2 py-2 hover:opacity-80">
                  <div className="flex flex-col">
                    <span className="font-medium">
                      #{q.numero} · {c?.razon_social ?? c?.nombre ?? "Sin nombre"}
                    </span>
                    <span className="text-xs text-zinc-500">
                      rev. {q.revision_actual} · {c?.tipo_cliente ? TIPO_CLIENTE[c.tipo_cliente] : "tipo sin definir"} · listo {timeAgo(q.updated_at)}
                    </span>
                  </div>
                  <span className="text-sm font-medium">{formatMoney(q.total)}</span>
                </Link>
              </li>
            );
          })}
          {!listos?.length && <li className="py-4 text-sm text-zinc-500">Nada para aprobar.</li>}
        </ul>
      </Card>
    </div>
  );
}
