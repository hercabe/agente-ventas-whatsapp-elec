"use client";

import { useActionState } from "react";
import { btn } from "@/components/ui";
import { approveQuoteAction, descartarAction, pedirCambiosAction, type ActionState } from "./actions";

function Feedback({ state }: { state: ActionState }) {
  if (!state) return null;
  return <p className={`text-sm ${state.ok ? "text-green-700 dark:text-green-500" : "text-red-600"}`}>{state.message}</p>;
}

export function ApprovalPanel(props: {
  quoteId: string;
  revision: number;
  canApprove: boolean;
  sinMargen: boolean;
  listaNombre: string | null;
  agregados: number;
  bajoCosto: number;
}) {
  const [approveState, approve, approving] = useActionState(approveQuoteAction, undefined);
  const [changesState, changes, requesting] = useActionState(pedirCambiosAction, undefined);
  const [discardState, discard, discarding] = useActionState(descartarAction, undefined);

  return (
    <div className="flex flex-col gap-4">
      <form action={approve} className="flex flex-col gap-2">
        <input type="hidden" name="quoteId" value={props.quoteId} />
        <input type="hidden" name="revision" value={props.revision} />
        {props.sinMargen && (
          <label className="flex items-start gap-2 rounded-md bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <input type="checkbox" name="confirmSinMargen" className="mt-1" />
            <span>⚠️ {props.listaNombre ?? "Esta lista"} es <b>venta sin margen</b> (al costo). Confirmo que es intencional.</span>
          </label>
        )}
        {props.agregados > 0 && (
          <label className="flex items-start gap-2 rounded-md bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <input type="checkbox" name="confirmAgregados" className="mt-1" />
            <span>
              El cliente agregó {props.agregados} renglón(es) después de cotizar. Confirmo enviar esta versión igual (o pedí cambios para re-cotizar).
            </span>
          </label>
        )}
        {props.bajoCosto > 0 && (
          <p className="rounded-md bg-red-50 p-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
            ⚠️ {props.bajoCosto} línea(s) por debajo del costo.
          </p>
        )}
        <button disabled={!props.canApprove || approving} className={btn.primary}>
          {approving ? "Aprobando…" : `Aprobar y enviar rev. ${props.revision}`}
        </button>
        <Feedback state={approveState} />
      </form>

      <form action={changes} className="flex flex-col gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <input type="hidden" name="quoteId" value={props.quoteId} />
        <label className="text-sm font-medium" htmlFor="indicaciones">Volver a la mesa de cotización</label>
        <textarea
          id="indicaciones"
          name="indicaciones"
          rows={3}
          placeholder='Ej.: "cambiar las térmicas por marca Sica", "sacar el ítem 4", "usar Lista 6"'
          className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        />
        <button disabled={requesting} className={btn.secondary}>{requesting ? "Enviando…" : "Pedir cambios"}</button>
        <Feedback state={changesState} />
      </form>

      <form action={discard} className="flex items-center gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <input type="hidden" name="quoteId" value={props.quoteId} />
        <input name="motivo" placeholder="Motivo (opcional)" className="flex-1 rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
        <button disabled={discarding} className={btn.danger}>Descartar</button>
      </form>
      <Feedback state={discardState} />
    </div>
  );
}
