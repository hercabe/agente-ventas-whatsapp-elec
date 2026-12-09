"use client";

import { useActionState } from "react";
import { PASSWORD_MIN } from "@/lib/password-policy";
import { setPassword } from "./actions";

const input =
  "rounded-md border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900";

export function SetPasswordForm() {
  const [state, action, pending] = useActionState(setPassword, undefined);
  return (
    <form action={action} className="flex w-full flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm">
        Nueva contraseña
        <input name="password" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className={input} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Repetir contraseña
        <input name="confirm" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className={input} />
      </label>
      <p className="text-xs text-zinc-500">Mínimo {PASSWORD_MIN} caracteres, con letras y números. No uses una contraseña que ya uses en otro sitio.</p>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <button
        disabled={pending}
        className="rounded-md bg-green-600 px-4 py-2 font-medium text-white hover:bg-green-700 disabled:opacity-50"
      >
        Guardar contraseña
      </button>
    </form>
  );
}
