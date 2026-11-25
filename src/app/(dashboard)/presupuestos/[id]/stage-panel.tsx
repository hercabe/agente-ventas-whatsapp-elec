"use client";

import { useActionState } from "react";
import { STAGE_LABELS as LABELS, STAGE_TRANSITIONS as NEXT } from "@/lib/quotes/stages";
import { moverEtapaAction } from "./actions";

export function StagePanel({ quoteId, estado }: { quoteId: string; estado: string }) {
  const [state, action, pending] = useActionState(moverEtapaAction, undefined);
  const options = NEXT[estado] ?? [];
  if (!options.length) return null;
  return (
    <form action={action} className="flex flex-col gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
      <input type="hidden" name="quoteId" value={quoteId} />
      <span className="text-sm font-medium">Seguimiento comercial</span>
      <select name="estado" className="rounded-md border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900">
        {options.map((o) => <option key={o} value={o}>{LABELS[o]}</option>)}
      </select>
      <input name="motivo" placeholder="Motivo (si es perdido)" className="rounded-md border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
      <button disabled={pending} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">Mover etapa</button>
      {state && <span className={`text-xs ${state.ok ? "text-green-700" : "text-red-600"}`}>{state.message}</span>}
    </form>
  );
}
