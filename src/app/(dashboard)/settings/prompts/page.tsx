import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { FIXED_GUARDRAILS } from "@/lib/agent/prompt";
import { ActionForm, inputCls } from "@/components/action-form";
import { Badge, Card } from "@/components/ui";
import { publishPromptVersion, savePromptDraft } from "../actions";
import { NotAdmin, requireAdminView } from "../admin-only";

const LABELS: Record<string, { title: string; help: string }> = {
  global: { title: "Prompt global del bot", help: "Personalidad, forma de hablar y reglas generales del negocio." },
  onboarding: { title: "Alta del cliente", help: "Cómo saludar y pedir el nombre (el tipo se pregunta con botones)." },
  pedido: { title: "Recepción del pedido", help: "Cómo confirmar el pedido y qué decir mientras se cotiza." },
  general: { title: "Respuestas generales", help: "Horarios, dirección, formas de pago, consultas varias." },
};

export default function PromptsPage() {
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
  const { data: prompts } = await supabase
    .from("prompts")
    .select("id, key, prompt_versions(id, version, content, status, created_at, published_at)")
    .eq("workspace_id", m.workspaceId);
  const order = ["global", "onboarding", "pedido", "general"];

  return (
    <div className="flex flex-col gap-4">
      <Card title="Guardrails fijos (no editables)">
        <pre className="whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-400">{FIXED_GUARDRAILS}</pre>
        <p className="mt-2 text-xs text-zinc-500">Además, todo mensaje del bot pasa por un filtro que bloquea precios, montos, costos, listas y confirmaciones de stock.</p>
      </Card>
      {(prompts ?? [])
        .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
        .map((p) => {
          const versions = [...((p.prompt_versions ?? []) as { id: string; version: number; content: string; status: string; created_at: string; published_at: string | null }[])].sort((a, b) => b.version - a.version);
          const published = versions.find((v) => v.status === "published");
          const latest = versions[0];
          return (
            <Card key={p.id} title={LABELS[p.key]?.title ?? p.key} actions={published ? <Badge tone="green">v{published.version} publicada</Badge> : <Badge tone="amber">sin publicar</Badge>}>
              <p className="mb-2 text-xs text-zinc-500">{LABELS[p.key]?.help}</p>
              <ActionForm action={savePromptDraft} hideSubmit>
                <input type="hidden" name="promptId" value={p.id} />
                <textarea name="content" rows={6} defaultValue={latest?.content ?? ""} className={inputCls} placeholder="Escribí las instrucciones…" />
                <div className="flex gap-2">
                  <button name="publish" value="0" className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">Guardar borrador</button>
                  <button name="publish" value="1" className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white">Guardar y publicar</button>
                </div>
              </ActionForm>
              {versions.length > 0 && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-zinc-500">Historial ({versions.length})</summary>
                  <ul className="mt-2 flex flex-col gap-2">
                    {versions.map((v) => (
                      <li key={v.id} className="rounded border border-zinc-100 p-2 dark:border-zinc-800">
                        <div className="flex items-center gap-2 text-xs">
                          <b>v{v.version}</b> <Badge tone={v.status === "published" ? "green" : v.status === "draft" ? "amber" : "zinc"}>{v.status}</Badge>
                          <span className="text-zinc-500">{formatDateTime(v.created_at)}</span>
                          {v.status !== "published" && (
                            <ActionForm action={publishPromptVersion} hideSubmit className="ml-auto">
                              <input type="hidden" name="versionId" value={v.id} />
                              <button className="text-green-700 hover:underline">Publicar esta</button>
                            </ActionForm>
                          )}
                        </div>
                        <pre className="mt-1 whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-400">{v.content}</pre>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          );
        })}
    </div>
  );
}
