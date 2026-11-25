"use client";

import { useActionState } from "react";
import { importCatalog } from "./actions";

export function ImportForm() {
  const [state, action, pending] = useActionState(importCatalog, undefined);
  return (
    <form action={action} className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <p className="text-sm font-medium">Importar catálogo (CSV exportado del ERP)</p>
      <p className="text-xs text-zinc-500">
        Columnas: código, descripción, marca, rubro/categoría, unidad, múltiplo, stock, costo, activo. Actualiza por código.
      </p>
      <div className="flex items-center gap-2">
        <input name="file" type="file" accept=".csv,.txt" required className="text-sm" />
        <button
          disabled={pending}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
        >
          {pending ? "Importando…" : "Importar"}
        </button>
      </div>
      {state?.ok === false && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.ok && (
        <div className="text-sm text-green-700 dark:text-green-500">
          {state.filasOk} de {state.filasTotal} filas importadas.
          {state.errores.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-amber-700 dark:text-amber-500">
              {state.errores.map((e) => (
                <li key={e.fila}>
                  Fila {e.fila}: {e.motivo}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
