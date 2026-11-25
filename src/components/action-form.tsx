"use client";

import { useActionState, type ReactNode } from "react";

type State = { ok: boolean; message: string } | undefined;

/** Formulario genérico para Server Actions con feedback. */
export function ActionForm({
  action,
  children,
  submitLabel = "Guardar",
  className = "flex flex-col gap-3",
  hideSubmit = false,
}: {
  action: (prev: State, fd: FormData) => Promise<State>;
  children: ReactNode;
  submitLabel?: string;
  className?: string;
  hideSubmit?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className={className}>
      {children}
      {!hideSubmit && (
        <div className="flex items-center gap-3">
          <button disabled={pending} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50">
            {pending ? "Guardando…" : submitLabel}
          </button>
          {state && <span className={`text-sm ${state.ok ? "text-green-700 dark:text-green-500" : "text-red-600"}`}>{state.message}</span>}
        </div>
      )}
      {hideSubmit && state && <span className={`text-xs ${state.ok ? "text-green-700" : "text-red-600"}`}>{state.message}</span>}
    </form>
  );
}

export const inputCls = "w-full rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}
