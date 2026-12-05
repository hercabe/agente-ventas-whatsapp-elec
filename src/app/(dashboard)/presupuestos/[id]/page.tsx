import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getMembership, hasRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadQuoteForApproval, snapshotFor } from "@/lib/quotes/approve";
import { markupToMargenPct } from "@/lib/pricing";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { Badge, Card, EstadoBadge, QUOTE_ESTADO, TIPO_CLIENTE } from "@/components/ui";
import { ApprovalPanel } from "./approval-panel";
import { StagePanel } from "./stage-panel";

export default function PresupuestoPage({ params }: PageProps<"/presupuestos/[id]">) {
  return (
    <div className="flex flex-col gap-4">
      <Link href="/cotizador" className="text-sm text-zinc-500 hover:underline">← Cotizador</Link>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando presupuesto…</p>}>
        <Detalle params={params} />
      </Suspense>
    </div>
  );
}

type Revision = {
  id: string;
  revision: number;
  origen: string;
  total: number;
  price_list_name: string | null;
  created_at: string;
  indicaciones_aplicadas: string | null;
  notas: string | null;
  diff: { agregadas: { descripcion: string; cantidad: number }[]; quitadas: { descripcion: string; cantidad: number }[]; modificadas: { descripcion: string; cantidad_anterior: number; cantidad: number; precio_anterior: number; precio: number }[]; total_anterior: number; total_nuevo: number } | null;
};

type Internals = { revision_id: string; markup_pct: number; costo_total: number; margen_pct: number; lineas_bajo_costo: number; lineas_costos: { codigo: string; costo_unitario: number | null; costo_total: number }[] };

async function Detalle({ params }: { params: PageProps<"/presupuestos/[id]">["params"] }) {
  const { id } = await params;
  const m = await getMembership();
  const supabase = await createClient();
  const canSeeCosts = hasRole(m, ["admin", "vendedor"]);

  const { data: quote } = await supabase
    .from("quotes")
    .select("id, numero, revision_actual, estado, price_list_id, price_list_name, iva_modo, aprobado_at, aprobado_revision, enviado_at, enviado_revision, pedido_cambios, quote_request_id, contacts(id, nombre, razon_social, tipo_cliente, phone_e164)")
    .eq("id", id)
    .eq("workspace_id", m.workspaceId)
    .maybeSingle();
  if (!quote) notFound();

  const q = await loadQuoteForApproval(supabase, id, m.workspaceId);
  const snapshot = snapshotFor(q);

  const [{ data: revisions }, { data: request }, { data: internals }, { data: priceList }, { data: items }] = await Promise.all([
    supabase.from("quote_revisions").select("id, revision, origen, total, price_list_name, created_at, indicaciones_aplicadas, notas, diff").eq("quote_id", id).order("revision", { ascending: false }),
    supabase.from("quote_requests").select("renglones, texto_original, recibido_at").eq("id", quote.quote_request_id).single(),
    canSeeCosts ? supabase.from("quote_revision_internals").select("revision_id, markup_pct, costo_total, margen_pct, lineas_bajo_costo, lineas_costos") : Promise.resolve({ data: [] as Internals[] }),
    canSeeCosts && quote.price_list_id ? supabase.from("price_lists").select("aviso_sin_margen, markup_pct").eq("id", quote.price_list_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("quote_items").select("orden, renglon_cliente, codigo, confianza, origen, propuesto_product_id, product_id, dudas").eq("quote_id", id).order("orden"),
  ]);

  const revs = (revisions ?? []) as Revision[];
  const current = revs.find((r) => r.revision === quote.revision_actual);
  const intByRev = new Map(((internals ?? []) as Internals[]).map((i) => [i.revision_id, i]));
  const currentInt = current ? intByRev.get(current.id) : undefined;
  const costByCode = new Map((currentInt?.lineas_costos ?? []).map((l) => [l.codigo, l]));
  const contact = (Array.isArray(quote.contacts) ? quote.contacts[0] : quote.contacts) as { nombre: string | null; razon_social: string | null; tipo_cliente: string | null; phone_e164: string } | null;
  const renglones = (request?.renglones ?? []) as { texto_cliente: string; cantidad: number; unidad?: string; agregado_post_cotizacion?: boolean }[];
  const agregados = renglones.filter((r) => r.agregado_post_cotizacion).length;
  const canApprove = hasRole(m, ["admin", "vendedor"]) && quote.estado === "listo_para_aprobar";

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Presupuesto #{quote.numero}</h1>
        <Badge>rev. {quote.revision_actual}</Badge>
        <EstadoBadge map={QUOTE_ESTADO} estado={quote.estado} />
        <span className="text-sm text-zinc-500">
          {contact?.razon_social ?? contact?.nombre ?? "Sin nombre"} · {contact?.tipo_cliente ? TIPO_CLIENTE[contact.tipo_cliente] : "tipo sin definir"} · {contact?.phone_e164}
        </span>
      </header>

      {quote.pedido_cambios && (
        <p className="rounded-md bg-violet-50 p-3 text-sm text-violet-900 dark:bg-violet-950 dark:text-violet-200">
          Cambios pedidos (pendiente de re-cotizar): {quote.pedido_cambios}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-4">
          <Card title="Vista previa exacta del mensaje al cliente">
            <div className="flex flex-col gap-2">
              {snapshot.mensajes.map((msg, i) => (
                <pre key={i} className="whitespace-pre-wrap rounded-lg bg-[#dcf8c6] p-3 font-sans text-sm text-zinc-900 dark:bg-[#005c4b] dark:text-zinc-50">
                  {msg}
                </pre>
              ))}
            </div>
          </Card>

          <Card title="Líneas (detalle interno)">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase text-zinc-500">
                  <tr>
                    <th className="py-1 pr-2">Pedido del cliente</th>
                    <th className="py-1 pr-2">Producto</th>
                    <th className="py-1 pr-2 text-right">Cant.</th>
                    <th className="py-1 pr-2 text-right">P. unit.</th>
                    {canSeeCosts && <th className="py-1 pr-2 text-right">Costo u.</th>}
                    <th className="py-1 pr-2">Confianza</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.lineas.map((l, i) => {
                    const it = items?.[i];
                    const corrected = it && it.propuesto_product_id && it.product_id && it.propuesto_product_id !== it.product_id;
                    const c = l.codigo ? costByCode.get(l.codigo) : undefined;
                    return (
                      <tr key={i} className={`border-t border-zinc-100 dark:border-zinc-800 ${l.es_alternativa ? "text-zinc-500" : ""}`}>
                        <td className="py-1 pr-2 text-zinc-600 dark:text-zinc-400">{it?.renglon_cliente ?? "—"}</td>
                        <td className="py-1 pr-2">
                          {l.es_alternativa && <Badge>alternativa</Badge>} {l.descripcion}{" "}
                          <span className="font-mono text-xs text-zinc-400">{l.codigo}</span>
                          {l.sin_stock && <> <Badge tone="red">sin stock</Badge></>}
                          {corrected && <> <Badge tone="violet">corregido</Badge></>}
                          {it?.dudas && <div className="text-xs text-amber-700">Duda: {it.dudas}</div>}
                        </td>
                        <td className="py-1 pr-2 text-right">{formatNumber(l.cantidad)}</td>
                        <td className="py-1 pr-2 text-right">{formatMoney(l.precio_unitario)}</td>
                        {canSeeCosts && (
                          <td className={`py-1 pr-2 text-right ${c?.costo_unitario != null && l.precio_unitario < c.costo_unitario ? "text-red-600" : ""}`}>
                            {formatMoney(c?.costo_unitario)}
                          </td>
                        )}
                        <td className="py-1 pr-2 text-xs">{it?.confianza ?? "—"}{it?.origen ? ` · ${it.origen}` : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Pedido original del cliente">
            <ul className="list-disc pl-5 text-sm">
              {renglones.map((r, i) => (
                <li key={i}>
                  {r.texto_cliente} {r.cantidad ? `· ${formatNumber(r.cantidad)} ${r.unidad ?? ""}` : ""}
                  {r.agregado_post_cotizacion && <> <Badge tone="amber">agregado después</Badge></>}
                </li>
              ))}
            </ul>
            {request?.texto_original && <p className="mt-2 text-xs text-zinc-500">“{request.texto_original}”</p>}
          </Card>

          <Card title="Revisiones">
            <ol className="flex flex-col gap-3">
              {revs.map((r) => {
                const int = intByRev.get(r.id);
                return (
                  <li key={r.id} className="text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <b>rev. {r.revision}</b>
                      <span className="text-zinc-500">{formatDateTime(r.created_at)} · {r.origen}</span>
                      <span>{formatMoney(r.total)}</span>
                      {canSeeCosts && int && <span className="text-xs text-zinc-500">margen {formatNumber(int.margen_pct)} %</span>}
                      {quote.enviado_revision === r.revision && <Badge tone="green">enviada</Badge>}
                    </div>
                    {r.indicaciones_aplicadas && <p className="text-xs text-violet-700 dark:text-violet-400">Indicaciones: {r.indicaciones_aplicadas}</p>}
                    {r.notas && <p className="text-xs text-zinc-500">Notas: {r.notas}</p>}
                    {r.diff && (
                      <ul className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                        {r.diff.agregadas.map((d, i) => <li key={`a${i}`} className="text-green-700">+ {d.descripcion} ({formatNumber(d.cantidad)})</li>)}
                        {r.diff.quitadas.map((d, i) => <li key={`q${i}`} className="text-red-700">− {d.descripcion} ({formatNumber(d.cantidad)})</li>)}
                        {r.diff.modificadas.map((d, i) => (
                          <li key={`m${i}`}>~ {d.descripcion}: {formatNumber(d.cantidad_anterior)} → {formatNumber(d.cantidad)}, {formatMoney(d.precio_anterior)} → {formatMoney(d.precio)}</li>
                        ))}
                        <li>Total: {formatMoney(r.diff.total_anterior)} → {formatMoney(r.diff.total_nuevo)}</li>
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>

        <aside className="flex flex-col gap-4">
          {canSeeCosts && currentInt && (
            <Card title="Resumen interno (solo equipo)">
              <dl className="grid grid-cols-2 gap-y-1 text-sm">
                <dt className="text-zinc-500">Lista</dt>
                <dd>{quote.price_list_name} ({formatNumber(currentInt.markup_pct)} % markup)</dd>
                <dt className="text-zinc-500">IVA</dt>
                <dd>{quote.iva_modo === "mas_iva" ? "+ IVA" : "IVA incluido"}</dd>
                <dt className="text-zinc-500">Neto</dt>
                <dd>{formatMoney(snapshot.neto)}</dd>
                <dt className="text-zinc-500">Total</dt>
                <dd className="font-semibold">{formatMoney(snapshot.total)}</dd>
                <dt className="text-zinc-500">Costo</dt>
                <dd>{formatMoney(currentInt.costo_total)}</dd>
                <dt className="text-zinc-500">Margen s/venta</dt>
                <dd>{formatNumber(currentInt.margen_pct)} % <span className="text-xs text-zinc-500">(teórico {formatNumber(markupToMargenPct(Number(currentInt.markup_pct)))} %)</span></dd>
                <dt className="text-zinc-500">Validez</dt>
                <dd>{formatDate(snapshot.validez_hasta)}</dd>
              </dl>
            </Card>
          )}

          <Card title="Aprobación">
            {quote.aprobado_at && (
              <p className="mb-2 text-sm text-zinc-600 dark:text-zinc-400">
                Aprobada rev. {quote.aprobado_revision} el {formatDateTime(quote.aprobado_at)}
                {quote.enviado_at ? ` · enviada ${formatDateTime(quote.enviado_at)}` : " · envío pendiente"}
              </p>
            )}
            {hasRole(m, ["admin", "vendedor"]) ? (
              <ApprovalPanel
                quoteId={quote.id}
                revision={quote.revision_actual}
                canApprove={canApprove}
                sinMargen={Boolean(priceList?.aviso_sin_margen)}
                listaNombre={quote.price_list_name}
                agregados={agregados}
                bajoCosto={currentInt?.lineas_bajo_costo ?? 0}
              />
            ) : (
              <p className="text-sm text-zinc-500">Tu rol (viewer) no puede aprobar.</p>
            )}
            {hasRole(m, ["admin", "vendedor"]) && <StagePanel quoteId={quote.id} estado={quote.estado} />}
            {!canApprove && quote.estado !== "listo_para_aprobar" && hasRole(m, ["admin", "vendedor"]) && (
              <p className="mt-2 text-xs text-zinc-500">Solo se aprueba en estado “Listo para aprobar”.</p>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
