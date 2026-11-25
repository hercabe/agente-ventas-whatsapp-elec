import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { ActionForm, Field, inputCls } from "@/components/action-form";
import { Card } from "@/components/ui";
import { saveBusinessInfo } from "../actions";
import { saveClientSettingsAction } from "../../clientes/actions";
import { NotAdmin, requireAdminView } from "../admin-only";

export default function NegocioPage() {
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
  const [{ data }, { data: cs }] = await Promise.all([
    supabase.from("business_info").select("data").eq("workspace_id", m.workspaceId).single(),
    supabase.from("client_settings").select("dias_inactividad").eq("workspace_id", m.workspaceId).maybeSingle(),
  ]);
  const b = (data?.data ?? {}) as Record<string, string | string[] | { p: string; r: string }[]>;
  const txt = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
  const list = (k: string) => (Array.isArray(b[k]) ? (b[k] as string[]).join("\n") : "");
  const faqs = Array.isArray(b.faqs) ? (b.faqs as { p: string; r: string }[]).map((f) => `${f.p} | ${f.r}`).join("\n") : "";

  return (
    <div className="flex flex-col gap-4">
      <Card title="Información del negocio (la usa el bot para responder; nunca precios)">
        <ActionForm action={saveBusinessInfo}>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Nombre del negocio"><input name="nombre" defaultValue={txt("nombre")} className={inputCls} /></Field>
            <Field label="Rubro"><input name="rubro" defaultValue={txt("rubro") || "Materiales eléctricos"} className={inputCls} /></Field>
            <Field label="Horarios"><input name="horarios" defaultValue={txt("horarios")} placeholder="Lunes a viernes 8 a 18, sábados 9 a 13" className={inputCls} /></Field>
            <Field label="Dirección"><input name="direccion" defaultValue={txt("direccion")} className={inputCls} /></Field>
            <Field label="Zona de envío"><input name="zona_envio" defaultValue={txt("zona_envio")} className={inputCls} /></Field>
            <Field label="Envíos (texto, sin montos)" hint="El bot no da precios: describí la política, ej. 'consultar costo según zona'."><input name="costo_envio_texto" defaultValue={txt("costo_envio_texto")} className={inputCls} /></Field>
            <Field label="Retiro / envío"><input name="retiro_envio" defaultValue={txt("retiro_envio")} className={inputCls} /></Field>
            <Field label="Tono"><input name="tono" defaultValue={txt("tono")} placeholder="Cordial y directo, tuteo" className={inputCls} /></Field>
            <Field label="Formas de pago (una por línea)"><textarea name="formas_pago" defaultValue={list("formas_pago")} rows={3} className={inputCls} /></Field>
            <Field label="Marcas que trabaja (una por línea)"><textarea name="marcas" defaultValue={list("marcas")} rows={3} className={inputCls} /></Field>
            <Field label="Qué puede prometer el bot"><textarea name="puede_prometer" defaultValue={txt("puede_prometer")} rows={2} className={inputCls} /></Field>
            <Field label="Qué NO puede prometer"><textarea name="no_puede_prometer" defaultValue={txt("no_puede_prometer")} rows={2} className={inputCls} /></Field>
          </div>
          <Field label="Políticas (cambios, garantías, facturación)"><textarea name="politicas" defaultValue={txt("politicas")} rows={3} className={inputCls} /></Field>
          <Field label="Preguntas frecuentes" hint="Una por línea: pregunta | respuesta"><textarea name="faqs" defaultValue={faqs} rows={5} className={inputCls} /></Field>
        </ActionForm>
      </Card>

      <Card title="Clientes">
        <ActionForm action={saveClientSettingsAction}>
          <Field label="Días sin actividad" hint="Un cliente que espera respuesta o está en negociación pasa a “Sin actividad” después de estos días sin mensajes ni movimientos.">
            <input name="dias_inactividad" type="number" min={1} max={365} defaultValue={cs?.dias_inactividad ?? 15} className={`${inputCls} max-w-32`} />
          </Field>
        </ActionForm>
      </Card>
    </div>
  );
}
