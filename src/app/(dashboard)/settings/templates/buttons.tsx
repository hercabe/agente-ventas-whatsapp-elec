"use client";

import { useActionState } from "react";
import { createBaseTemplates, syncTemplates } from "./actions";

export function TemplateButtons() {
  const [syncState, sync, syncing] = useActionState(syncTemplates, undefined);
  const [baseState, base, creating] = useActionState(createBaseTemplates, undefined);
  const state = baseState ?? syncState;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={sync}><button disabled={syncing} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">{syncing ? "Sincronizando…" : "Sincronizar con YCloud"}</button></form>
      <form action={base}><button disabled={creating} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white">{creating ? "Enviando…" : "Crear templates base"}</button></form>
      {state && <span className={`text-xs ${state.ok ? "text-green-700" : "text-red-600"}`}>{state.message}</span>}
    </div>
  );
}
