import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { ActionForm, Field, inputCls } from "@/components/action-form";
import { Badge, Card } from "@/components/ui";
import { NotAdmin, requireAdminView } from "../admin-only";
import { createTemplateAction, setTemplatePurpose } from "./actions";
import { TemplateButtons } from "./buttons";

const TONE: Record<string, "green" | "amber" | "red" | "zinc"> = { APPROVED: "green", PENDING: "amber", IN_APPEAL: "amber", REJECTED: "red", PAUSED: "red", DISABLED: "red" };
const PURPOSES = [
  ["", "—"],
  ["presupuesto_listo", "Presupuesto listo (ventana cerrada)"],
  ["retomar_conversacion", "Retomar conversación"],
  ["aclaracion_pedido", "Aclaración de pedido"],
  ["otro", "Otro"],
] as const;

export default function TemplatesPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const { m, isAdmin } = await requireAdminView();
  if (!isAdmin) return <NotAdmin />;
  const supabase = await createClient();
  const { data: templates } = await supabase.from("templates").select("*").eq("workspace_id", m.workspaceId).order("name");

  return (
    <div className="flex flex-col gap-4">
      <Card title="Templates de WhatsApp" actions={<TemplateButtons />}>
        <p className="mb-2 text-xs text-zinc-500">
          Fuera de la ventana de 24 h solo se pueden enviar templates aprobados por Meta. El flujo usa: <b>presupuesto_listo</b> (aviso de presupuesto con ventana cerrada), <b>retomar_conversacion</b> y <b>aclaracion_pedido</b>.
        </p>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-zinc-500">
            <tr><th className="py-1">Nombre</th><th>Estado</th><th>Categoría</th><th>Uso en el flujo</th><th>Sincronizado</th></tr>
          </thead>
          <tbody>
            {(templates ?? []).map((t) => {
              const body = ((t.components as { type: string; text?: string }[]) ?? []).find((c) => c.type?.toUpperCase() === "BODY")?.text;
              return (
                <tr key={t.id} className="border-t border-zinc-100 align-top dark:border-zinc-800">
                  <td className="py-2">
                    <div className="font-mono text-xs">{t.name} <span className="text-zinc-400">({t.language})</span></div>
                    {body && <div className="max-w-md text-xs text-zinc-500">{body}</div>}
                  </td>
                  <td className="py-2">
                    <Badge tone={TONE[t.status] ?? "zinc"}>{t.status}</Badge>
                    {t.rejection_reason && <div className="text-xs text-red-600">{t.rejection_reason}</div>}
                  </td>
                  <td className="py-2 text-xs">{t.category}</td>
                  <td className="py-2">
                    <ActionForm action={setTemplatePurpose} hideSubmit className="flex items-center gap-1">
                      <input type="hidden" name="id" value={t.id} />
                      <select name="purpose" defaultValue={t.purpose ?? ""} className="rounded border border-zinc-300 bg-transparent px-1 py-0.5 text-xs dark:border-zinc-700">
                        {PURPOSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                      <button className="text-xs text-green-700">OK</button>
                    </ActionForm>
                  </td>
                  <td className="py-2 text-xs text-zinc-500">{formatDateTime(t.synced_at)}</td>
                </tr>
              );
            })}
            {!templates?.length && <tr><td colSpan={5} className="py-4 text-center text-zinc-500">Sin templates. Creá los base o sincronizá.</td></tr>}
          </tbody>
        </table>
      </Card>

      <Card title="Nuevo template">
        <ActionForm action={createTemplateAction} submitLabel="Enviar a validación">
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Nombre" hint="minúsculas_y_guiones_bajos"><input name="name" required pattern="[a-z0-9_]+" className={inputCls} /></Field>
            <Field label="Categoría">
              <select name="category" className={inputCls}><option value="UTILITY">Utilidad</option><option value="MARKETING">Marketing</option></select>
            </Field>
            <Field label="Uso en el flujo">
              <select name="purpose" className={inputCls}>{PURPOSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </Field>
          </div>
          <Field label="Cuerpo (idioma: es)" hint="Variables {{1}}, {{2}}… consecutivas; no al inicio ni al final."><textarea name="body" rows={3} required className={inputCls} /></Field>
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Ejemplos de variables" hint="Separados por |, uno por variable"><input name="examples" className={inputCls} placeholder="Juan | 125" /></Field>
            <Field label="Botones de respuesta rápida" hint="Opcional, separados por | (máx 3)"><input name="quickReplies" className={inputCls} /></Field>
            <Field label="Pie (opcional)"><input name="footer" maxLength={60} className={inputCls} /></Field>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}
