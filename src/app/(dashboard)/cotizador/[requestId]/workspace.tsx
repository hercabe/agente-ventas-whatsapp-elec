"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btn, Card } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { applyOps, pendientes, type Op } from "@/lib/cotizador/model/ops";
import type { ChatMsg, Propuesta } from "@/lib/cotizador/model/types";
import { resumen, type PriceCtx } from "@/lib/cotizador/model/view";
import type { Redondeo } from "@/lib/pricing";
import { aclaracionAction, chatAction, configAction, generarAction, guardarAction, opsAction, type CotizadorConfig, type SessionState } from "./actions";
import { RenglonCard } from "./renglon-card";

export type ListaPrecio = { id: string; nombre: string; markupPct: number; sinMargen: boolean; usadaVeces: number };

type Props = {
  requestId: string;
  initial: SessionState | null;
  listas: ListaPrecio[];
  ivaPct: number;
  redondeo?: Redondeo;
  initialConfig: CotizadorConfig;
  referencia: string;
};

export function Workspace({ requestId, initial, listas, ivaPct, redondeo, initialConfig, referencia }: Props) {
  const router = useRouter();
  const [session, setSession] = useState<SessionState | null>(initial);
  const [config, setConfig] = useState<CotizadorConfig>(initialConfig);
  const [error, setError] = useState<string | null>(null);
  const [generating, startGenerating] = useTransition();
  const started = useRef(false);

  // Al entrar sin sesión, la IA arma la propuesta sola (igual que escribir /cotizar).
  useEffect(() => {
    if (initial || started.current) return;
    started.current = true;
    startGenerating(async () => {
      const r = await generarAction(requestId);
      if (r.ok) setSession(r.data);
      else setError(r.message);
    });
  }, [initial, requestId]);

  const rehacer = () => {
    if (!confirm("¿Rehacer la propuesta desde cero? Se pierden los cambios de la tabla.")) return;
    setError(null);
    startGenerating(async () => {
      const r = await generarAction(requestId, true);
      if (r.ok) setSession(r.data);
      else setError(r.message);
    });
  };

  if (!session) {
    return (
      <Card>
        {generating || !error ? (
          <div className="flex flex-col items-center gap-3 py-12 text-center">
            <span className="h-8 w-8 animate-spin rounded-full border-4 border-zinc-200 border-t-green-600" aria-hidden />
            <p className="font-medium">La IA está armando la propuesta…</p>
            <p className="max-w-md text-sm text-zinc-500">Interpreta el pedido, busca en tu stock todas las opciones de cada marca y descarta las que no cumplen técnicamente. Tarda entre 15 y 60 segundos.</p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <p className="text-sm text-red-600">{error}</p>
            <button className={btn.primary} onClick={() => { setError(null); started.current = false; startGenerating(async () => { const r = await generarAction(requestId); if (r.ok) setSession(r.data); else setError(r.message); }); }}>
              Reintentar
            </button>
          </div>
        )}
      </Card>
    );
  }

  return (
    <Editor
      key={session.id + session.propuesta.generado_at}
      requestId={requestId}
      session={session}
      setSession={setSession}
      listas={listas}
      ivaPct={ivaPct}
      redondeo={redondeo}
      config={config}
      setConfig={setConfig}
      referencia={referencia}
      generating={generating}
      onRehacer={rehacer}
      onSaved={(quoteId) => router.push(`/presupuestos/${quoteId}`)}
      topError={error}
    />
  );
}

function Editor({
  requestId,
  session,
  setSession,
  listas,
  ivaPct,
  redondeo,
  config,
  setConfig,
  referencia,
  generating,
  onRehacer,
  onSaved,
  topError,
}: {
  requestId: string;
  session: SessionState;
  setSession: (s: SessionState) => void;
  listas: ListaPrecio[];
  ivaPct: number;
  redondeo?: Redondeo;
  config: CotizadorConfig;
  setConfig: (c: CotizadorConfig) => void;
  referencia: string;
  generating: boolean;
  onRehacer: () => void;
  onSaved: (quoteId: string) => void;
  topError: string | null;
}) {
  const [propuesta, setPropuesta] = useState<Propuesta>(session.propuesta);
  const [chat, setChat] = useState<ChatMsg[]>(session.chat);
  const [aviso, setAviso] = useState<string | null>(topError);
  const [saving, startSaving] = useTransition();
  const [chatting, startChat] = useTransition();
  const [draft, setDraft] = useState("");
  const chatEnd = useRef<HTMLDivElement>(null);

  const lista = listas.find((l) => l.id === config.priceListId) ?? null;
  const ctx: PriceCtx | null = useMemo(
    () => (lista && config.ivaModo ? { markupPct: lista.markupPct, ivaModo: config.ivaModo, ivaPct, redondeo } : null),
    [lista, config.ivaModo, ivaPct, redondeo],
  );
  const totales = useMemo(() => (ctx ? resumen(propuesta, ctx) : null), [propuesta, ctx]);
  const faltan = pendientes(propuesta);
  const adicionales = useMemo(() => new Set(propuesta.renglones.filter((r) => r.adicional_de).map((r) => r.id)), [propuesta]);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: "nearest" });
  }, [chat.length]);

  // Cambios con clics: se aplican al instante y se guardan en el servidor.
  const apply = (ops: Op[]) => {
    const local = applyOps(propuesta, ops);
    if (local.errores.length) setAviso(local.errores.join(" · "));
    setPropuesta(local.propuesta);
    void opsAction(session.id, ops).then((r) => {
      if (!r.ok) setAviso(r.message);
      else {
        setPropuesta(r.data.propuesta);
        setSession({ ...session, propuesta: r.data.propuesta, chat });
      }
    });
  };

  const updateConfig = (patch: Partial<CotizadorConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    void configAction(session.id, next).then((r) => !r.ok && setAviso(r.message));
  };

  const send = (text: string) => {
    const t = text.trim();
    if (!t) return;
    setDraft("");
    setChat((c) => [...c, { role: "user", text: t, at: new Date().toISOString() }]);
    startChat(async () => {
      const r = await chatAction(session.id, t);
      if (!r.ok) {
        setChat((c) => [...c, { role: "assistant", text: `⚠️ ${r.message}`, at: new Date().toISOString() }]);
        return;
      }
      setPropuesta(r.data.propuesta);
      setChat(r.data.chat);
      setSession(r.data);
    });
  };

  const guardar = () => {
    setAviso(null);
    startSaving(async () => {
      const r = await guardarAction(session.id, config);
      if (!r.ok) setAviso(r.message);
      else onSaved(r.data.quoteId);
    });
  };

  const sinStock = propuesta.renglones.filter((r) => !r.quitado && r.elegido && (r.opciones.find((o) => o.codigo === r.elegido)?.stock ?? 0) < r.cantidad).length;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-zinc-500">
            {propuesta.renglones.length} renglones · elegí una opción por ítem (la marcada ★ es la recomendada: stock primero, después la más barata).
            {!ctx && " Elegí lista e IVA para ver precios."}
          </p>
          <button className={btn.secondary} onClick={onRehacer} disabled={generating}>
            {generating ? "Rehaciendo…" : "Rehacer propuesta"}
          </button>
        </div>
        {aviso && (
          <p className="flex items-start justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <span>{aviso}</span>
            <button onClick={() => setAviso(null)} className="text-xs underline">
              cerrar
            </button>
          </p>
        )}
        {propuesta.renglones.map((r, i) => (
          <RenglonCard key={r.id} n={i + 1} renglon={r} ctx={ctx} onOps={apply} adicionales={adicionales} />
        ))}
        <p className="text-xs text-zinc-500">
          Al guardar, las opciones que dejaste en cada renglón quedan registradas como equivalentes entre marcas y la próxima vez aparecen solas. Si una no lo es, tocá ✕ en esa opción. Los adicionales (kit/combo) también se recuerdan y se pueden editar en Aprendizaje técnico → Kits/combos.
        </p>
      </div>

      <aside className="flex flex-col gap-4 xl:sticky xl:top-4 xl:self-start">
        <Card title="Precios y condiciones">
          <div className="flex flex-col gap-3 text-sm">
            <label className="flex flex-col gap-1">
              <span className="font-medium">Lista de precios</span>
              <select
                value={config.priceListId ?? ""}
                onChange={(e) => updateConfig({ priceListId: e.target.value || null })}
                className="rounded-md border border-zinc-300 px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900"
              >
                <option value="">Elegí una lista…</option>
                {listas.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nombre} · markup {l.markupPct}%{l.sinMargen ? " · SIN MARGEN" : ""}{l.usadaVeces ? ` · usada ${l.usadaVeces}× con este cliente` : ""}
                  </option>
                ))}
              </select>
              <span className="text-xs text-zinc-500">{referencia}</span>
            </label>
            <fieldset className="flex flex-col gap-1">
              <span className="font-medium">IVA</span>
              <div className="flex gap-4">
                {(["mas_iva", "iva_incluido"] as const).map((v) => (
                  <label key={v} className="flex items-center gap-1">
                    <input type="radio" name="iva" checked={config.ivaModo === v} onChange={() => updateConfig({ ivaModo: v })} />
                    {v === "mas_iva" ? `+ IVA (${ivaPct}%)` : "IVA incluido"}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1">
              <span className="font-medium">Condiciones (las ve el cliente)</span>
              <textarea
                defaultValue={config.condiciones ?? ""}
                onBlur={(e) => updateConfig({ condiciones: e.target.value })}
                rows={2}
                placeholder="Forma de pago, retiro o envío, plazo de los ítems sin stock…"
                className="rounded-md border border-zinc-300 px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">Notas internas (para quien aprueba)</span>
              <textarea defaultValue={config.notas ?? ""} onBlur={(e) => updateConfig({ notas: e.target.value })} rows={2} className="rounded-md border border-zinc-300 px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900" />
            </label>

            {totales && (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-md bg-zinc-50 p-3 dark:bg-zinc-900">
                <dt className="text-zinc-500">Neto</dt>
                <dd className="text-right">{formatMoney(totales.neto)}</dd>
                <dt className="text-zinc-500">IVA</dt>
                <dd className="text-right">{formatMoney(totales.iva)}</dd>
                <dt className="font-semibold">Total</dt>
                <dd className="text-right font-semibold">{formatMoney(totales.total)}</dd>
                <dt className="text-zinc-500">Costo</dt>
                <dd className="text-right text-zinc-500">{formatMoney(totales.costoTotal)}</dd>
                <dt className="text-zinc-500">Ganancia</dt>
                <dd className="text-right text-zinc-500">
                  {formatMoney(totales.ganancia)} ({totales.margenPct.toLocaleString("es-AR", { maximumFractionDigits: 1 })}%)
                </dd>
              </dl>
            )}
            {lista?.sinMargen && <p className="text-xs font-medium text-red-600">⚠️ {lista.nombre} es venta SIN MARGEN (al costo).</p>}
            {totales && totales.manuales > 0 && <p className="text-xs text-violet-700">{totales.manuales} ítem(s) con precio fijado a mano (no usan la lista).</p>}
            {totales && totales.bajoCosto > 0 && <p className="text-xs font-medium text-red-600">⚠️ {totales.bajoCosto} ítem(s) por debajo del costo.</p>}
            {sinStock > 0 && <p className="text-xs text-amber-700">{sinStock} ítem(s) sin stock suficiente: aclaralo en condiciones (plazo de entrega).</p>}
            {faltan.length > 0 && <p className="text-xs text-amber-700">Falta elegir producto en {faltan.length} renglón(es) (o quitalos).</p>}
            <button className={btn.primary} onClick={guardar} disabled={saving || !ctx || faltan.length > 0}>
              {saving ? "Guardando…" : "Guardar y pasar a aprobación"}
            </button>
            <p className="text-xs text-zinc-500">Queda “listo para aprobar”. Nada se envía al cliente hasta que alguien lo apruebe.</p>
          </div>
        </Card>

        <Card title="Pedile cambios a la IA">
          <div className="flex max-h-[420px] flex-col gap-2 overflow-y-auto text-sm">
            {chat.map((m, i) => (
              <div key={i} className={`rounded-lg px-3 py-2 ${m.role === "user" ? "ml-8 bg-green-50 dark:bg-green-950" : "mr-8 bg-zinc-100 dark:bg-zinc-800"}`}>
                <p className="whitespace-pre-wrap">{m.text}</p>
                {m.cambios && m.cambios.length > 0 && (
                  <ul className="mt-1 list-disc pl-4 text-xs text-zinc-500">
                    {m.cambios.map((c, k) => (
                      <li key={k}>{c}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            {chatting && <p className="mr-8 animate-pulse rounded-lg bg-zinc-100 px-3 py-2 text-zinc-500 dark:bg-zinc-800">Pensando…</p>}
            <div ref={chatEnd} />
          </div>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={chatting}
              placeholder='Ej.: "en térmicas usá Sica", "el cable va por rollo de 100 m"'
              className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
            />
            <button className={btn.primary} disabled={chatting || !draft.trim()}>
              Enviar
            </button>
          </form>
          <div className="mt-2 flex flex-wrap gap-1">
            {["Mostrame la opción más barata en cada ítem", "Priorizá lo que tiene stock", "¿Qué dudas hay que preguntarle al cliente?"].map((s) => (
              <button key={s} type="button" disabled={chatting} onClick={() => send(s)} className="rounded-full border border-zinc-300 px-2 py-0.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800">
                {s}
              </button>
            ))}
          </div>
        </Card>

        <Aclaracion requestId={requestId} />
        <p className="text-right text-xs text-zinc-400">Costo de IA de esta cotización: US$ {session.costoIaUsd.toFixed(3)}</p>
      </aside>
    </div>
  );
}

function Aclaracion({ requestId }: { requestId: string }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!open) {
    return (
      <button className={btn.secondary} onClick={() => setOpen(true)}>
        Preguntarle algo al cliente por WhatsApp
      </button>
    );
  }
  return (
    <Card title="Pregunta al cliente">
      <form
        className="flex flex-col gap-2 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const text = String(new FormData(e.currentTarget).get("pregunta") ?? "");
          start(async () => {
            const r = await aclaracionAction(requestId, text);
            setMsg(r.ok ? { ok: true, text: "Listo: el bot se la envía al cliente." } : { ok: false, text: r.message });
          });
        }}
      >
        <textarea name="pregunta" rows={3} placeholder="Ej.: ¿El caño es corrugado o rígido? ¿Cuántos metros necesitás?" className="rounded-md border border-zinc-300 px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900" />
        <p className="text-xs text-zinc-500">Sin precios, montos ni stock: el sistema lo bloquea.</p>
        <div className="flex items-center gap-2">
          <button className={btn.primary} disabled={pending}>
            {pending ? "Enviando…" : "Enviar pregunta"}
          </button>
          <button type="button" className={btn.secondary} onClick={() => setOpen(false)}>
            Cerrar
          </button>
        </div>
        {msg && <p className={msg.ok ? "text-green-700" : "text-red-600"}>{msg.text}</p>}
      </form>
    </Card>
  );
}
