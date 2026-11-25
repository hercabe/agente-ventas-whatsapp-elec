"use client";

import { useActionState, useRef, useState } from "react";
import { addNote, sendHumanMessage, sendTemplateMessage, type InboxState } from "../actions";

type Template = { id: string; name: string; purpose: string | null; variables: number; preview: string };

export function Composer({ conversationId, windowOpen, isAdmin, templates }: { conversationId: string; windowOpen: boolean; isAdmin: boolean; templates: Template[] }) {
  const [mode, setMode] = useState<"message" | "note" | "template">(windowOpen ? "message" : "template");
  const [override, setOverride] = useState(false);
  const [tplId, setTplId] = useState(templates[0]?.id ?? "");
  const formRef = useRef<HTMLFormElement>(null);
  // Nonce por envío: clave de idempotencia del outbox (un doble click no duplica).
  const [msgState, msgAction, sending] = useActionState(async (p: InboxState, fd: FormData) => {
    fd.set("nonce", crypto.randomUUID());
    const r = await sendHumanMessage(p, fd);
    if (r?.ok) formRef.current?.reset();
    return r;
  }, undefined);
  const [noteState, noteAction, noting] = useActionState(addNote, undefined);
  const [tplState, tplAction, sendingTpl] = useActionState(async (p: InboxState, fd: FormData) => {
    fd.set("nonce", crypto.randomUUID());
    return sendTemplateMessage(p, fd);
  }, undefined);
  const tpl = templates.find((t) => t.id === tplId);
  const state = mode === "message" ? msgState : mode === "note" ? noteState : tplState;

  const tab = (k: typeof mode, label: string) => (
    <button type="button" onClick={() => setMode(k)} className={`rounded px-2 py-0.5 text-xs ${mode === k ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "text-zinc-500"}`}>
      {label}
    </button>
  );

  return (
    <div className="border-t border-zinc-200 p-3 dark:border-zinc-800">
      <div className="mb-2 flex items-center gap-1">
        {tab("message", "Mensaje")}
        {tab("template", "Template")}
        {tab("note", "Nota interna")}
        {state && <span className={`ml-auto text-xs ${state.ok ? "text-green-700" : "text-red-600"}`}>{state.message}</span>}
      </div>

      {mode === "message" && (
        <form ref={formRef} action={msgAction} className="flex flex-col gap-2">
          <input type="hidden" name="conversationId" value={conversationId} />
          {!windowOpen && (
            <div className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              La ventana de 24 h está cerrada: Meta solo permite templates aprobados.
              {isAdmin && (
                <label className="mt-1 flex items-center gap-2">
                  <input type="checkbox" name="override" checked={override} onChange={(e) => setOverride(e.target.checked)} />
                  Forzar texto libre (admin, queda auditado; si la ventana está realmente cerrada, Meta lo rechaza igual)
                </label>
              )}
              {override && <input name="overrideReason" required minLength={5} placeholder="Motivo del override" className="mt-1 w-full rounded border border-amber-300 bg-white px-2 py-1 text-xs dark:bg-zinc-900" />}
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea name="text" rows={2} placeholder="Escribí un mensaje…" className="flex-1 resize-none rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900" disabled={!windowOpen && !override} />
            <div className="flex flex-col gap-1">
              <input name="file" type="file" className="w-28 text-[10px]" disabled={!windowOpen && !override} />
              <button disabled={sending || (!windowOpen && !override)} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                {sending ? "…" : "Enviar"}
              </button>
            </div>
          </div>
        </form>
      )}

      {mode === "template" && (
        templates.length ? (
          <form action={tplAction} className="flex flex-col gap-2">
            <input type="hidden" name="conversationId" value={conversationId} />
              <select name="templateId" value={tplId} onChange={(e) => setTplId(e.target.value)} className="rounded-md border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900">
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.purpose ? ` (${t.purpose})` : ""}</option>)}
            </select>
            {tpl && <p className="text-xs text-zinc-500">{tpl.preview}</p>}
            {tpl && Array.from({ length: tpl.variables }, (_, i) => (
              <input key={`${tpl.id}-${i}`} name="param" required placeholder={`Variable {{${i + 1}}}`} className="rounded-md border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
            ))}
            <button disabled={sendingTpl} className="self-end rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">Enviar template</button>
          </form>
        ) : (
          <p className="text-xs text-zinc-500">No hay templates aprobados. Crealos en Configuración → Templates.</p>
        )
      )}

      {mode === "note" && (
        <form action={noteAction} className="flex items-end gap-2">
          <input type="hidden" name="conversationId" value={conversationId} />
          <textarea name="text" rows={2} placeholder="Nota interna (el cliente no la ve)…" className="flex-1 resize-none rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-800 dark:bg-amber-950" />
          <button disabled={noting} className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">Guardar</button>
        </form>
      )}
    </div>
  );
}
