"use client";

import { useState, useTransition } from "react";
import { btn } from "@/components/ui";
import { inputCls } from "@/components/action-form";
import { buscarProductosAction, saveKitAction, type ProductoLite } from "./actions";

type Item = ProductoLite & { cantidad: number; nota: string | null };
export type KitInicial = {
  id: string;
  nombre: string;
  disparador_texto: string | null;
  disparador: ProductoLite | null;
  activo: boolean;
  notas: string | null;
  items: Item[];
};

/** Alta (initial = null) o edición de un kit/combo. */
export function KitEditor({ initial }: { initial: KitInicial | null }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return initial ? (
      <button className="text-xs text-green-700 underline dark:text-green-500" onClick={() => setOpen(true)}>
        Editar
      </button>
    ) : (
      <button className={btn.primary} onClick={() => setOpen(true)}>
        + Nuevo kit / combo
      </button>
    );
  }
  return <Form initial={initial} onClose={() => setOpen(false)} />;
}

function Form({ initial, onClose }: { initial: KitInicial | null; onClose: () => void }) {
  const [nombre, setNombre] = useState(initial?.nombre ?? "");
  const [texto, setTexto] = useState(initial?.disparador_texto ?? "");
  const [disparador, setDisparador] = useState<ProductoLite | null>(initial?.disparador ?? null);
  const [activo, setActivo] = useState(initial?.activo ?? true);
  const [notas, setNotas] = useState(initial?.notas ?? "");
  const [items, setItems] = useState<Item[]>(initial?.items ?? []);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const guardar = () => {
    setError(null);
    start(async () => {
      const r = await saveKitAction({
        id: initial?.id ?? null,
        nombre,
        disparador_texto: texto.trim() || null,
        disparador_product_id: disparador?.product_id ?? null,
        activo,
        notas: notas.trim() || null,
        items: items.map((i) => ({ product_id: i.product_id, cantidad: i.cantidad, nota: i.nota?.trim() || null })),
      });
      if (r.ok) onClose();
      else setError(r.message);
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-violet-200 bg-violet-50/40 p-3 text-sm dark:border-violet-900 dark:bg-violet-950/20">
      <label className="flex flex-col gap-1">
        <span className="font-medium">Nombre</span>
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej.: Lámpara + portalámpara" className={inputCls} />
      </label>

      <fieldset className="flex flex-col gap-2 rounded-md border border-zinc-200 p-2 dark:border-zinc-800">
        <legend className="px-1 font-medium">Cuándo se sugiere (uno o los dos)</legend>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-zinc-600 dark:text-zinc-400">Si el renglón del cliente contiene estas palabras (todas)</span>
          <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder='Ej.: "lampara" o "bastidor"' className={inputCls} />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-zinc-600 dark:text-zinc-400">…o si entre las opciones aparece este producto</span>
          {disparador ? (
            <p className="flex items-center gap-2">
              <span className="font-mono text-xs">{disparador.codigo}</span> {disparador.descripcion}
              <button className="text-xs text-zinc-500 underline" onClick={() => setDisparador(null)}>
                quitar
              </button>
            </p>
          ) : (
            <Picker placeholder="Buscar producto disparador…" onPick={setDisparador} />
          )}
        </div>
      </fieldset>

      <div className="flex flex-col gap-2">
        <span className="font-medium">Productos adicionales que se ofrecen</span>
        {items.length > 0 && (
          <ul className="flex flex-col gap-1">
            {items.map((it, i) => (
              <li key={it.product_id} className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={0.001}
                  step="any"
                  value={it.cantidad}
                  onChange={(e) => setItems(items.map((x, k) => (k === i ? { ...x, cantidad: Number(e.target.value) } : x)))}
                  className="w-20 rounded border border-zinc-300 px-1 py-0.5 text-right dark:border-zinc-700 dark:bg-zinc-900"
                  aria-label="Cantidad por unidad"
                  title="Cantidad por cada unidad pedida"
                />
                <span className="text-xs text-zinc-500">× c/u</span>
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-mono text-xs">{it.codigo}</span> · <span className="font-medium">{it.marca ?? "Sin marca"}</span> · {it.descripcion}
                </span>
                <input
                  value={it.nota ?? ""}
                  onChange={(e) => setItems(items.map((x, k) => (k === i ? { ...x, nota: e.target.value } : x)))}
                  placeholder="nota (opcional)"
                  className="w-40 rounded border border-zinc-300 px-1 py-0.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                />
                <button className="text-xs text-red-600" onClick={() => setItems(items.filter((_, k) => k !== i))}>
                  quitar
                </button>
              </li>
            ))}
          </ul>
        )}
        <Picker
          placeholder="Buscar producto adicional (código, descripción o marca)…"
          excluir={items.map((i) => i.product_id)}
          onPick={(p) => setItems([...items, { ...p, cantidad: 1, nota: null }])}
        />
      </div>

      <label className="flex flex-col gap-1">
        <span className="font-medium">Notas internas (opcional)</span>
        <input value={notas} onChange={(e) => setNotas(e.target.value)} className={inputCls} />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} /> Activo (se sugiere en el cotizador)
      </label>

      {error && <p className="text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button className={btn.primary} onClick={guardar} disabled={pending}>
          {pending ? "Guardando…" : "Guardar kit"}
        </button>
        <button className={btn.secondary} onClick={onClose} disabled={pending}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

function Picker({ placeholder, excluir = [], onPick }: { placeholder: string; excluir?: string[]; onPick: (p: ProductoLite) => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<ProductoLite[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const buscar = () =>
    start(async () => {
      const r = await buscarProductosAction(q);
      if (r.ok) {
        setRes(r.data);
        setErr(null);
      } else setErr(r.message);
    });
  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (q.trim().length >= 2) buscar();
            }
          }}
          placeholder={placeholder}
          className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
        />
        <button type="button" className="rounded-md border border-zinc-300 px-2 dark:border-zinc-700" disabled={pending || q.trim().length < 2} onClick={buscar}>
          {pending ? "…" : "Buscar"}
        </button>
      </div>
      {err && <p className="text-xs text-red-600">{err}</p>}
      {res && (
        <ul className="max-h-52 overflow-y-auto rounded border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          {res
            .filter((p) => !excluir.includes(p.product_id))
            .map((p) => (
              <li key={p.product_id}>
                <button
                  type="button"
                  className="w-full truncate px-2 py-1 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900"
                  onClick={() => {
                    onPick(p);
                    setRes(null);
                    setQ("");
                  }}
                >
                  <span className="font-mono text-xs">{p.codigo}</span> · <span className="font-medium">{p.marca ?? "Sin marca"}</span> · {p.descripcion}
                </button>
              </li>
            ))}
          {!res.length && <li className="px-2 py-1 text-zinc-500">Sin resultados.</li>}
        </ul>
      )}
    </div>
  );
}
