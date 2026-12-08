import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { ActionForm, Field, inputCls } from "@/components/action-form";
import { Card } from "@/components/ui";
import { saveAgentSettings } from "../actions";
import { NotAdmin, requireAdminView } from "../admin-only";

export default function IaPage() {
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
  const { data: s } = await supabase.from("agent_settings").select("*").eq("workspace_id", m.workspaceId).single();
  const models = (s?.models ?? {}) as Record<string, string | string[]>;
  return (
    <ActionForm action={saveAgentSettings}>
      <Card title="Buffer: agrupa los mensajes del cliente antes de responder">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Espera de silencio (s)" hint="Se reinicia con cada mensaje"><input name="buffer_delay_s" defaultValue={String((s?.buffer_delay_ms ?? 20000) / 1000)} className={inputCls} /></Field>
          <Field label="Espera si llega audio/imagen/documento (s)"><input name="buffer_media_delay_s" defaultValue={String((s?.buffer_media_delay_ms ?? 45000) / 1000)} className={inputCls} /></Field>
          <Field label="Espera máxima total (s)"><input name="buffer_max_wait_s" defaultValue={String((s?.buffer_max_wait_ms ?? 180000) / 1000)} className={inputCls} /></Field>
        </div>
      </Card>
      <Card title="Modelos (OpenRouter)">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Conversación"><input name="model_conversation" defaultValue={String(models.conversation ?? "")} className={inputCls} /></Field>
          <Field label="Análisis / extracción del pedido"><input name="model_analysis" defaultValue={String(models.analysis ?? "")} className={inputCls} /></Field>
          <Field label="Visión (fotos, PDF)"><input name="model_vision" defaultValue={String(models.vision ?? "")} className={inputCls} /></Field>
          <Field label="Transcripción de audios"><input name="model_transcription" defaultValue={String(models.transcription ?? "")} className={inputCls} /></Field>
          <Field label="Cotizador (pantalla Cotizador)" hint="Vacío = anthropic/claude-sonnet-5.5"><input name="model_cotizador" defaultValue={String(models.cotizador ?? "")} placeholder="anthropic/claude-sonnet-5.5" className={inputCls} /></Field>
          <Field label="Fallbacks (separados por coma)"><input name="fallbacks" defaultValue={Array.isArray(models.fallbacks) ? models.fallbacks.join(", ") : ""} className={inputCls} /></Field>
          <Field label="Pasos máximos de herramientas"><input name="max_tool_steps" defaultValue={String(s?.max_tool_steps ?? 4)} className={inputCls} /></Field>
        </div>
      </Card>
      <Card title="Handoff">
        <Field label="Mensaje al derivar a humano" hint="Sin precios: pasa por el guardrail"><textarea name="handoff_message" defaultValue={s?.handoff_message ?? ""} rows={2} className={inputCls} /></Field>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" name="auto_pause_on_phone_reply" defaultChecked={s?.auto_pause_on_phone_reply ?? true} />
          Si alguien responde desde el celular (coexistencia), apagar la IA en esa conversación
        </label>
      </Card>
    </ActionForm>
  );
}
