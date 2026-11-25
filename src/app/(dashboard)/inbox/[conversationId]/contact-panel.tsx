"use client";

import { useActionState } from "react";
import Link from "next/link";
import { updateContact } from "../actions";

type Contact = { id: string; nombre: string | null; profile_name: string | null; phone_e164: string; tipo_cliente: string | null; razon_social: string | null; cuit: string | null; tags: string[]; notas: string | null };
type Quote = { id: string; numero: number; estado: string; total: number; created_at: string };

const input = "w-full rounded border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-900";

export function ContactPanel({ contact, quotes, canEdit }: { contact: Contact; quotes: Quote[]; canEdit: boolean }) {
  const [state, action, pending] = useActionState(updateContact, undefined);
  return (
    <aside className="hidden w-72 shrink-0 flex-col gap-3 overflow-y-auto border-l border-zinc-200 p-3 text-sm xl:flex dark:border-zinc-800">
      <h3 className="font-semibold">Ficha del cliente</h3>
      <p className="text-xs text-zinc-500">{contact.phone_e164}{contact.profile_name ? ` · perfil: ${contact.profile_name}` : ""}</p>
      <form action={action} className="flex flex-col gap-2">
        <input type="hidden" name="contactId" value={contact.id} />
        <fieldset disabled={!canEdit || pending} className="flex flex-col gap-2">
          <label className="text-xs">Nombre<input name="nombre" defaultValue={contact.nombre ?? ""} className={input} /></label>
          <label className="text-xs">Tipo de cliente
            <select name="tipo_cliente" defaultValue={contact.tipo_cliente ?? ""} className={input}>
              <option value="">Sin definir</option><option value="consumidor_final">Consumidor final</option><option value="empresa">Empresa</option><option value="electricista">Electricista</option>
            </select>
          </label>
          <label className="text-xs">Razón social<input name="razon_social" defaultValue={contact.razon_social ?? ""} className={input} /></label>
          <label className="text-xs">CUIT<input name="cuit" defaultValue={contact.cuit ?? ""} className={input} /></label>
          <label className="text-xs">Etiquetas (coma)<input name="tags" defaultValue={contact.tags.join(", ")} className={input} /></label>
          <label className="text-xs">Notas<textarea name="notas" rows={3} defaultValue={contact.notas ?? ""} className={input} /></label>
          {canEdit && <button className="self-start rounded bg-green-600 px-2 py-1 text-xs font-medium text-white">Guardar ficha</button>}
        </fieldset>
        {state && <span className={`text-xs ${state.ok ? "text-green-700" : "text-red-600"}`}>{state.message}</span>}
      </form>
      <Link href={`/clientes/${contact.id}`} className="text-xs text-blue-600 hover:underline">
        Ver ficha y seguimiento →
      </Link>
      <div>
        <h4 className="mb-1 text-xs font-semibold uppercase text-zinc-500">Presupuestos</h4>
        <ul className="flex flex-col gap-1">
          {quotes.map((q) => (
            <li key={q.id}>
              <Link href={`/presupuestos/${q.id}`} className="flex justify-between text-xs hover:underline">
                <span>#{q.numero} · {q.estado}</span>
                <span>{new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(q.total)}</span>
              </Link>
            </li>
          ))}
          {!quotes.length && <li className="text-xs text-zinc-500">Sin presupuestos.</li>}
        </ul>
      </div>
    </aside>
  );
}
