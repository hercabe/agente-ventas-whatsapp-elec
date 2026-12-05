import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getMembership, hasRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge, TIPO_CLIENTE, timeAgo } from "@/components/ui";
import type { ChatMsg, Propuesta } from "@/lib/cotizador/model/types";
import type { Redondeo } from "@/lib/pricing";
import { Workspace, type ListaPrecio } from "./workspace";

// La IA puede tardar (interpretar + buscar en el stock + elegir equivalentes).
export const maxDuration = 120;

export default function CotizarPage({ params }: PageProps<"/cotizador/[requestId]">) {
  return (
    <div className="flex flex-col gap-4">
      <Link href="/cotizador" className="text-sm text-zinc-500 hover:underline">
        ← Cotizador
      </Link>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando pedido…</p>}>
        <Content params={params} />
      </Suspense>
    </div>
  );
}

type Contact = { nombre: string | null; razon_social: string | null; tipo_cliente: string | null };
const one = <T,>(x: T | T[] | null): T | null => (Array.isArray(x) ? (x[0] ?? null) : x);

async function Content({ params }: { params: PageProps<"/cotizador/[requestId]">["params"] }) {
  const { requestId } = await params;
  const m = await getMembership();
  if (!hasRole(m, ["admin", "vendedor"])) {
    return <p className="text-sm text-zinc-500">Tu rol no puede cotizar. Pedile a un admin que te dé permiso de vendedor.</p>;
  }
  const supabase = await createClient();
  const { data: r } = await supabase
    .from("quote_requests")
    .select("id, estado, renglones, adjuntos, texto_original, indicaciones_cambio, recibido_at, conversation_id, contact_id, contacts(nombre, razon_social, tipo_cliente)")
    .eq("id", requestId)
    .eq("workspace_id", m.workspaceId)
    .maybeSingle();
  if (!r) notFound();

  const [{ data: session }, { data: listas }, { data: settings }, { data: historial }, { data: quote }] = await Promise.all([
    supabase.from("cotizador_sessions").select("id, propuesta, chat, costo_ia_usd, price_list_id, iva_modo, condiciones, notas").eq("quote_request_id", requestId).eq("estado", "abierta").maybeSingle(),
    supabase.from("price_lists").select("id, nombre, orden, markup_pct, aviso_sin_margen").eq("workspace_id", m.workspaceId).eq("activa", true).order("orden"),
    supabase.from("pricing_settings").select("iva_pct, redondeo, condiciones_default").eq("workspace_id", m.workspaceId).maybeSingle(),
    supabase.from("quotes").select("price_list_id, price_list_name, iva_modo, created_at").eq("contact_id", r.contact_id).neq("quote_request_id", requestId).order("created_at", { ascending: false }).limit(10),
    supabase.from("quotes").select("id, numero, revision_actual, estado, price_list_id, iva_modo, condiciones").eq("quote_request_id", requestId).maybeSingle(),
  ]);

  const c = one(r.contacts as Contact | Contact[] | null);
  const renglones = (r.renglones as { texto_cliente: string; cantidad: number | null; unidad: string | null }[]) ?? [];
  const adjuntos = ((r.adjuntos as { media_text?: string; filename?: string; mime?: string }[]) ?? []).filter((a) => a.media_text);
  const usadas = new Map<string, number>();
  for (const h of historial ?? []) if (h.price_list_id) usadas.set(h.price_list_id, (usadas.get(h.price_list_id) ?? 0) + 1);
  const ultima = historial?.[0];

  const listasProps: ListaPrecio[] = (listas ?? []).map((l) => ({
    id: l.id,
    nombre: l.nombre,
    markupPct: Number(l.markup_pct),
    sinMargen: Boolean(l.aviso_sin_margen) || Number(l.markup_pct) === 0,
    usadaVeces: usadas.get(l.id) ?? 0,
  }));

  return (
    <>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">Cotizar · {c?.razon_social ?? c?.nombre ?? "Sin nombre"}</h1>
          {c?.tipo_cliente && <Badge>{TIPO_CLIENTE[c.tipo_cliente]}</Badge>}
          {quote && <Badge tone="blue">Presupuesto #{quote.numero} · rev. {quote.revision_actual}</Badge>}
          <span className="text-sm text-zinc-500">recibido {timeAgo(r.recibido_at)}</span>
          {r.conversation_id && (
            <Link href={`/inbox/${r.conversation_id}`} className="text-sm text-zinc-500 underline">
              ver conversación
            </Link>
          )}
        </div>
        {r.indicaciones_cambio && (
          <p className="rounded-md bg-violet-50 px-3 py-2 text-sm text-violet-900 dark:bg-violet-950 dark:text-violet-200">
            <strong>Cambios pedidos al revisar:</strong> {r.indicaciones_cambio}
          </p>
        )}
        <details className="rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
          <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">Pedido original del cliente ({renglones.length} renglones{adjuntos.length ? ` · ${adjuntos.length} adjuntos` : ""})</summary>
          <ul className="mt-2 list-disc pl-5">
            {renglones.map((x, i) => (
              <li key={i}>
                {x.cantidad ?? "?"} {x.unidad ?? ""} · {x.texto_cliente}
              </li>
            ))}
          </ul>
          {r.texto_original && <p className="mt-2 whitespace-pre-wrap text-zinc-500">{r.texto_original}</p>}
          {adjuntos.map((a, i) => (
            <p key={i} className="mt-2 whitespace-pre-wrap rounded bg-zinc-50 p-2 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
              📎 {a.filename ?? a.mime}: {a.media_text}
            </p>
          ))}
        </details>
      </header>

      <Workspace
        requestId={r.id}
        initial={
          session
            ? { id: session.id, propuesta: session.propuesta as Propuesta, chat: session.chat as ChatMsg[], costoIaUsd: Number(session.costo_ia_usd) }
            : null
        }
        listas={listasProps}
        ivaPct={Number(settings?.iva_pct ?? 21)}
        redondeo={(settings?.redondeo as Redondeo | undefined) ?? undefined}
        initialConfig={{
          priceListId: session?.price_list_id ?? quote?.price_list_id ?? null,
          ivaModo: (session?.iva_modo ?? quote?.iva_modo ?? null) as "mas_iva" | "iva_incluido" | null,
          condiciones: session?.condiciones ?? quote?.condiciones ?? settings?.condiciones_default ?? null,
          notas: session?.notas ?? null,
        }}
        referencia={ultima ? `Último presupuesto de este cliente: ${ultima.price_list_name ?? "lista ?"} · ${ultima.iva_modo === "iva_incluido" ? "IVA incluido" : "+ IVA"}` : "Cliente sin presupuestos anteriores."}
      />
    </>
  );
}
