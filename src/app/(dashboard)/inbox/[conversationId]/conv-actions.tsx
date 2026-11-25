"use client";

import { useActionState } from "react";
import { conversationAction } from "../actions";

export function ConvActions({ conversationId, status, aiEnabled }: { conversationId: string; status: string; aiEnabled: boolean }) {
  const [state, action, pending] = useActionState(conversationAction, undefined);
  const btn = (value: string, label: string, cls = "border-zinc-300 dark:border-zinc-700") => (
    <button name="action" value={value} disabled={pending} className={`rounded-md border px-2 py-1 text-xs hover:bg-zinc-100 disabled:opacity-50 dark:hover:bg-zinc-800 ${cls}`}>
      {label}
    </button>
  );
  return (
    <form action={action} className="flex flex-wrap items-center gap-1">
      <input type="hidden" name="conversationId" value={conversationId} />
      {aiEnabled ? btn("ai_off", "Apagar IA") : btn("ai_on", "Encender IA", "border-green-400 text-green-700")}
      {status !== "humano_activo" && btn("take", "Tomar")}
      {status === "humano_activo" && btn("release", "Devolver a la IA")}
      {status !== "handoff_pendiente" && btn("handoff", "Derivar a humano", "border-red-300 text-red-700")}
      {status !== "cerrada" && btn("close", "Cerrar")}
      {state && !state.ok && <span className="text-xs text-red-600">{state.message}</span>}
    </form>
  );
}
