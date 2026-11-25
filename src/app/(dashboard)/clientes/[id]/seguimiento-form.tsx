"use client";

import { useActionState, useState } from "react";
import { CLIENT_ESTADO } from "@/components/ui";
import { saveSeguimientoAction } from "../actions";

const input = "w-full rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";

export function SeguimientoForm(props: {
  contactId: string;
  canEdit: boolean;
  estadoAuto: string;
  estadoManual: string;
  stageMoves: string[];
  quoteNumero: number | null;
  proximo: string;
  nota: string;
}) {
  // Remonta el formulario cuando cambian los datos guardados (tras refresh()).
  return <Form key={`${props.estadoManual}|${props.estadoAuto}|${props.proximo}|${props.nota}`} {...props} />;
}

function Form({ contactId, canEdit, estadoAuto, estadoManual, stageMoves, quoteNumero, proximo, nota }: Parameters<typeof SeguimientoForm>[0]) {
  const [state, action, pending] = useActionState(saveSeguimientoAction, undefined);
  const [estado, setEstado] = useState(estadoManual);
  const mueveEtapa = stageMoves.includes(estado);

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="contactId" value={contactId} />
      <fieldset disabled={!canEdit || pending} className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Estado</span>
          <select name="estado" value={estado} onChange={(e) => setEstado(e.target.value)} className={input}>
            <option value="">Automático ({CLIENT_ESTADO[estadoAuto]?.label ?? estadoAuto})</option>
            {Object.entries(CLIENT_ESTADO).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
                {stageMoves.includes(k) ? ` (mueve el presupuesto #${quoteNumero})` : ""}
              </option>
            ))}
          </select>
          <span className="text-xs text-zinc-500">
            {mueveEtapa
              ? `Se cambia la etapa del presupuesto #${quoteNumero}; el cliente sigue en automático.`
              : estado
                ? "Queda puesto a mano hasta que pase algo nuevo (mensaje del cliente, pedido o presupuesto)."
                : "Se calcula a partir de pedidos, presupuestos y mensajes."}
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Próximo seguimiento</span>
          <input type="date" name="proximo_seguimiento" defaultValue={proximo} className={input} />
        </label>
        {estado === "perdido" && (
          <label className="flex flex-col gap-1 text-sm md:col-span-2">
            <span className="font-medium">Motivo de pérdida</span>
            <input name="motivo" placeholder="Precio, plazo, compró en otro lado…" className={input} />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm md:col-span-2">
          <span className="font-medium">Nota de seguimiento</span>
          <textarea name="seguimiento_nota" rows={2} defaultValue={nota} placeholder="Ej.: llamar para confirmar si recibió el presupuesto" className={input} />
        </label>
      </fieldset>
      {canEdit ? (
        <div className="flex items-center gap-3">
          <button disabled={pending} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50">
            {pending ? "Guardando…" : "Guardar seguimiento"}
          </button>
          {state && <span className={`text-sm ${state.ok ? "text-green-700 dark:text-green-500" : "text-red-600"}`}>{state.message}</span>}
        </div>
      ) : (
        <p className="text-xs text-zinc-500">Tu rol (viewer) es de solo lectura.</p>
      )}
    </form>
  );
}
