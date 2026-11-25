"use client";

import { useActionState } from "react";
import { updateContact } from "../../inbox/actions";

type Contact = { id: string; nombre: string | null; tipo_cliente: string | null; razon_social: string | null; cuit: string | null; tags: string[]; notas: string | null };

const input = "w-full rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";

export function DatosForm({ contact, canEdit }: { contact: Contact; canEdit: boolean }) {
  const [state, action, pending] = useActionState(updateContact, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="contactId" value={contact.id} />
      <fieldset disabled={!canEdit || pending} className="flex flex-col gap-3 text-sm">
        <label className="flex flex-col gap-1">Nombre<input name="nombre" defaultValue={contact.nombre ?? ""} className={input} /></label>
        <label className="flex flex-col gap-1">Tipo de cliente
          <select name="tipo_cliente" defaultValue={contact.tipo_cliente ?? ""} className={input}>
            <option value="">Sin definir</option>
            <option value="consumidor_final">Consumidor final</option>
            <option value="empresa">Empresa</option>
            <option value="electricista">Electricista</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">Razón social<input name="razon_social" defaultValue={contact.razon_social ?? ""} className={input} /></label>
        <label className="flex flex-col gap-1">CUIT<input name="cuit" defaultValue={contact.cuit ?? ""} className={input} /></label>
        <label className="flex flex-col gap-1">Etiquetas (separadas por coma)<input name="tags" defaultValue={contact.tags.join(", ")} className={input} /></label>
        <label className="flex flex-col gap-1">Notas<textarea name="notas" rows={4} defaultValue={contact.notas ?? ""} className={input} /></label>
      </fieldset>
      {canEdit && (
        <div className="flex items-center gap-3">
          <button disabled={pending} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50">
            {pending ? "Guardando…" : "Guardar datos"}
          </button>
          {state && <span className={`text-sm ${state.ok ? "text-green-700 dark:text-green-500" : "text-red-600"}`}>{state.message}</span>}
        </div>
      )}
    </form>
  );
}
