import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getMembership, hasRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatMoney } from "@/lib/format";
import { canMoveStage } from "@/lib/quotes/stages";
import { CLIENT_ESTADO_KEYS } from "@/lib/clients/estados";
import { Badge, Card, CLIENT_ESTADO, EstadoBadge, QUOTE_ESTADO, REQUEST_ESTADO, TIPO_CLIENTE, timeAgo } from "@/components/ui";
import { DatosForm } from "./datos-form";
import { SeguimientoForm } from "./seguimiento-form";

export default function ClientePage({ params }: PageProps<"/clientes/[id]">) {
  return (
    <div className="flex flex-col gap-4">
      <Link href="/clientes" className="text-sm text-zinc-500 hover:underline">← Clientes</Link>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando cliente…</p>}>
        <Detalle params={params} />
      </Suspense>
    </div>
  );
}

type Quote = { id: string; numero: number; estado: string; total: number; enviado_at: string | null; revision_actual: number };
type Request = { id: string; estado: string; recibido_at: string; renglones: { texto_cliente: string }[]; quotes: Quote | Quote[] | null };

async function Detalle({ params }: { params: PageProps<"/clientes/[id]">["params"] }) {
  const { id } = await params;
  const m = await getMembership();
  const supabase = await createClient();
  const canEdit = hasRole(m, ["admin", "vendedor"]);

  const [{ data: c }, { data: contact }, { data: requests }] = await Promise.all([
    supabase.from("client_overview").select("*").eq("id", id).eq("workspace_id", m.workspaceId).maybeSingle(),
    supabase.from("contacts").select("id, nombre, profile_name, phone_e164, tipo_cliente, razon_social, cuit, tags, notas").eq("id", id).eq("workspace_id", m.workspaceId).maybeSingle(),
    supabase
      .from("quote_requests")
      .select("id, estado, recibido_at, renglones, quotes(id, numero, estado, total, enviado_at, revision_actual)")
      .eq("contact_id", id)
      .eq("workspace_id", m.workspaceId)
      .order("recibido_at", { ascending: false })
      .limit(50),
  ]);
  if (!c || !contact) notFound();

  // Opciones del selector: automático + todos los estados. Las etapas comerciales
  // que el presupuesto activo admite se aplican sobre el presupuesto.
  const stageMoves = CLIENT_ESTADO_KEYS.filter((k) => canMoveStage(c.quote_estado, k));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{c.razon_social ?? c.nombre ?? c.profile_name ?? "Sin nombre"}</h1>
          <p className="text-sm text-zinc-500">
            {c.razon_social && c.nombre ? `${c.nombre} · ` : ""}
            {c.phone_e164}
            {c.tipo_cliente ? ` · ${TIPO_CLIENTE[c.tipo_cliente]}` : ""}
            {c.cuit ? ` · CUIT ${c.cuit}` : ""}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
            <EstadoBadge map={CLIENT_ESTADO} estado={c.estado} />
            {c.estado_es_manual && (
              <span>
                puesto a mano {timeAgo(c.estado_manual_at)} · automático: {CLIENT_ESTADO[c.estado_auto]?.label ?? c.estado_auto}
              </span>
            )}
            <span>· última actividad {timeAgo(c.ultima_actividad_at)}</span>
            {(c.tags as string[]).map((t) => <Badge key={t}>{t}</Badge>)}
          </div>
        </div>
        {c.conversation_id && (
          <Link href={`/inbox/${c.conversation_id}`} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
            Abrir conversación →
          </Link>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Seguimiento">
            <SeguimientoForm
              contactId={c.id}
              canEdit={canEdit}
              estadoAuto={c.estado_auto}
              estadoManual={c.estado_es_manual ? c.estado_manual : ""}
              stageMoves={stageMoves}
              quoteNumero={c.quote_numero}
              proximo={c.proximo_seguimiento ?? ""}
              nota={c.seguimiento_nota ?? ""}
            />
          </Card>

          <Card title={`Pedidos y presupuestos (${requests?.length ?? 0})`}>
            <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
              {((requests ?? []) as Request[]).map((r) => {
                const q = Array.isArray(r.quotes) ? (r.quotes[0] ?? null) : r.quotes;
                return (
                  <li key={r.id} className="flex flex-col gap-1 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-zinc-500">Pedido del {formatDateTime(r.recibido_at)} · {r.renglones.length} renglones</span>
                      {q ? (
                        <Link href={`/presupuestos/${q.id}`} className="flex items-center gap-2 text-sm hover:underline">
                          <span className="font-medium">#{q.numero}</span>
                          <span className="text-xs text-zinc-500">rev.{q.revision_actual}</span>
                          <EstadoBadge map={QUOTE_ESTADO} estado={q.estado} />
                          <span>{formatMoney(q.total)}</span>
                        </Link>
                      ) : (
                        <EstadoBadge map={REQUEST_ESTADO} estado={r.estado} />
                      )}
                    </div>
                    <p className="line-clamp-2 text-sm text-zinc-600 dark:text-zinc-400">{r.renglones.map((x) => x.texto_cliente).join(" · ")}</p>
                    {q?.enviado_at && <span className="text-xs text-zinc-500">Enviado {formatDateTime(q.enviado_at)}</span>}
                  </li>
                );
              })}
              {!requests?.length && <li className="py-4 text-sm text-zinc-500">Sin pedidos todavía.</li>}
            </ul>
          </Card>
        </div>

        <Card title="Datos del cliente">
          <DatosForm contact={contact} canEdit={canEdit} />
        </Card>
      </div>
    </div>
  );
}
