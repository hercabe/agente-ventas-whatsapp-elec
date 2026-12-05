"use client";

import { useState, useTransition } from "react";
import { Badge } from "@/components/ui";
import { formatMoney, formatNumber } from "@/lib/format";
import type { Op } from "@/lib/cotizador/model/ops";
import { cotizable, etiquetas } from "@/lib/cotizador/model/rank";
import type { Opcion, Renglon } from "@/lib/cotizador/model/types";
import { precioUnitario, type PriceCtx } from "@/lib/cotizador/model/view";
import { buscarAction } from "./actions";

const CONF_TONE = { alta: "green", media: "amber", baja: "red" } as const;
const ORIGEN: Record<Opcion["origen"], string> = {
  aprendido: "aprendido",
  alternativa: "equivalente confirmado",
  anterior: "revisión anterior",
  busqueda: "",
  manual: "agregado a mano",
};

const TAG_TONE: Record<string, string> = {
  "más barato": "bg-sky-100 text-sky-800",
  "sin stock": "bg-red-100 text-red-800",
  "stock parcial": "bg-amber-100 text-amber-800",
  "sin costo": "bg-red-100 text-red-800",
  inactivo: "bg-zinc-200 text-zinc-700",
  "costo viejo": "bg-amber-100 text-amber-800",
};

export function RenglonCard({ n, renglon: r, ctx, onOps }: { n: number; renglon: Renglon; ctx: PriceCtx | null; onOps: (ops: Op[]) => void }) {
  const [buscando, setBuscando] = useState(false);
  const elegido = r.opciones.find((o) => o.codigo === r.elegido);
  const subtotal = elegido && ctx ? (precioUnitario(elegido.costo, ctx) ?? 0) * r.cantidad : null;

  return (
    <section className={`rounded-lg border ${r.quitado ? "border-dashed border-zinc-300 opacity-60 dark:border-zinc-700" : "border-zinc-200 dark:border-zinc-800"}`}>
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-100 px-4 py-2 dark:border-zinc-800">
        <div className="flex min-w-0 flex-col">
          <span className="font-medium">
            #{n} · “{r.texto_cliente}”
          </span>
          {r.interpretacion && <span className="text-xs text-zinc-500">{r.interpretacion}</span>}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Badge tone={CONF_TONE[r.confianza]}>confianza {r.confianza}</Badge>
          <label className="flex items-center gap-1">
            Cant.
            <input
              type="number"
              min={0}
              step="any"
              defaultValue={r.cantidad}
              key={r.cantidad}
              onBlur={(e) => {
                const v = Number(e.target.value.replace(",", "."));
                if (v > 0 && v !== r.cantidad) onOps([{ op: "cantidad", renglon: r.id, cantidad: v }]);
              }}
              className="w-20 rounded border border-zinc-300 px-1 py-0.5 text-right dark:border-zinc-700 dark:bg-zinc-900"
            />
          </label>
          {subtotal !== null && !r.quitado && <span className="w-28 text-right font-medium">{formatMoney(subtotal)}</span>}
          <button className="text-xs text-zinc-500 underline" onClick={() => onOps([{ op: r.quitado ? "restaurar" : "quitar", renglon: r.id }])}>
            {r.quitado ? "volver a incluir" : "quitar"}
          </button>
        </div>
      </header>

      {r.dudas && (
        <p className="flex items-center justify-between gap-2 bg-amber-50 px-4 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <span>❓ {r.dudas}</span>
          <button className="underline" onClick={() => onOps([{ op: "duda", renglon: r.id, texto: null }])}>
            resuelta
          </button>
        </p>
      )}

      <ul className="divide-y divide-zinc-50 dark:divide-zinc-900">
        {r.opciones.map((o) => {
          const tags = etiquetas(o, r.cantidad, r.opciones);
          const puede = cotizable(o);
          const precio = ctx ? precioUnitario(o.costo, ctx) : null;
          return (
            <li key={o.codigo} className={`flex items-center gap-3 px-4 py-2 text-sm ${o.codigo === r.elegido ? "bg-green-50/70 dark:bg-green-950/40" : ""}`}>
              <input
                type="radio"
                name={`r-${r.id}`}
                checked={o.codigo === r.elegido}
                disabled={!puede || r.quitado}
                onChange={() => onOps([{ op: "elegir", renglon: r.id, codigo: o.codigo }])}
                aria-label={`Elegir ${o.codigo}`}
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">
                  {o.codigo === r.recomendado && <span title="Recomendado por el sistema">★ </span>}
                  <span className="font-medium">{o.marca ?? "Sin marca"}</span> · {o.descripcion}
                </span>
                <span className="flex flex-wrap items-center gap-1 text-xs text-zinc-500">
                  <span className="font-mono">{o.codigo}</span>
                  {ORIGEN[o.origen] && <span>· {ORIGEN[o.origen]}</span>}
                  {o.nota && <span>· {o.nota}</span>}
                  {tags.map((t) => (
                    <span key={t} className={`rounded px-1 ${TAG_TONE[t] ?? "bg-violet-100 text-violet-800"}`}>
                      {t}
                    </span>
                  ))}
                </span>
              </div>
              <div className="grid shrink-0 grid-cols-3 gap-3 text-right text-xs">
                <span title="Stock disponible">
                  <span className="block text-zinc-400">stock</span>
                  {formatNumber(o.stock)} {o.unidad}
                </span>
                <span title="Costo unitario (interno)">
                  <span className="block text-zinc-400">costo</span>
                  {formatMoney(o.costo)}
                </span>
                <span title="Precio unitario con la lista elegida">
                  <span className="block text-zinc-400">precio</span>
                  {precio === null ? "—" : formatMoney(precio)}
                </span>
              </div>
              <button
                className="shrink-0 rounded px-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                title="No es equivalente (el sistema lo recuerda)"
                onClick={() => onOps([{ op: "descartar_opcion", renglon: r.id, codigo: o.codigo }])}
              >
                ✕
              </button>
            </li>
          );
        })}
        {!r.opciones.length && <li className="px-4 py-3 text-sm text-zinc-500">No encontré productos equivalentes en el stock. Buscá uno a mano o pedíselo a la IA en el chat.</li>}
      </ul>

      <div className="px-4 py-2">
        {buscando ? (
          <Buscador
            excluir={r.opciones.map((o) => o.codigo)}
            onElegir={(o) => {
              onOps([{ op: "agregar_opcion", renglon: r.id, opcion: o, elegir: true }]);
              setBuscando(false);
            }}
            onCerrar={() => setBuscando(false)}
          />
        ) : (
          <button className="text-xs text-green-700 underline dark:text-green-500" onClick={() => setBuscando(true)}>
            + buscar otra opción en el stock
          </button>
        )}
      </div>
    </section>
  );
}

function Buscador({ excluir, onElegir, onCerrar }: { excluir: string[]; onElegir: (o: Opcion) => void; onCerrar: () => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Opcion[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await buscarAction(q);
            if (r.ok) {
              setRes(r.data.filter((o) => !excluir.includes(o.codigo)));
              setErr(null);
            } else setErr(r.message);
          });
        }}
      >
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, descripción o marca" className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
        <button className="rounded-md border border-zinc-300 px-2 text-sm dark:border-zinc-700" disabled={pending || q.trim().length < 2}>
          {pending ? "…" : "Buscar"}
        </button>
        <button type="button" className="text-xs text-zinc-500 underline" onClick={onCerrar}>
          cerrar
        </button>
      </form>
      {err && <p className="text-xs text-red-600">{err}</p>}
      {res && (
        <ul className="max-h-60 overflow-y-auto rounded border border-zinc-200 text-sm dark:border-zinc-800">
          {res.map((o) => (
            <li key={o.codigo}>
              <button
                disabled={o.costo === null}
                onClick={() => onElegir(o)}
                className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left hover:bg-zinc-50 disabled:opacity-50 dark:hover:bg-zinc-900"
              >
                <span className="truncate">
                  <span className="font-mono text-xs">{o.codigo}</span> · <span className="font-medium">{o.marca ?? "Sin marca"}</span> · {o.descripcion}
                </span>
                <span className="shrink-0 text-xs text-zinc-500">
                  stock {formatNumber(o.stock)} · {o.costo === null ? "sin costo" : formatMoney(o.costo)}
                </span>
              </button>
            </li>
          ))}
          {!res.length && <li className="px-2 py-1 text-zinc-500">Sin resultados.</li>}
        </ul>
      )}
    </div>
  );
}
