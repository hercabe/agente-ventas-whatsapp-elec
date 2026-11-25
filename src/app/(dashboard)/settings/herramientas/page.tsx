import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { allTools } from "@/lib/agent/tools/registry";
import "@/lib/agent/tools";
import { ActionForm } from "@/components/action-form";
import { Badge, Card } from "@/components/ui";
import { toggleTool } from "../actions";
import { NotAdmin, requireAdminView } from "../admin-only";

export default function HerramientasPage() {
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
  const { data } = await supabase.from("agent_tools").select("tool_key, enabled").eq("workspace_id", m.workspaceId);
  const disabled = new Set((data ?? []).filter((r) => !r.enabled).map((r) => r.tool_key));
  return (
    <Card title="Herramientas del bot (activables)">
      <p className="mb-3 text-xs text-zinc-500">
        La ventana de 24 h y los templates no son herramientas del modelo: los aplica el sistema en cada envío. Ninguna herramienta puede enviar precios.
      </p>
      <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
        {allTools().map((t) => {
          const on = t.core || !disabled.has(t.key);
          return (
            <li key={t.key} className="flex items-center justify-between gap-3 py-2">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium">
                  {t.label} {t.core && <Badge>obligatoria</Badge>}
                </div>
                <p className="text-xs text-zinc-500">{t.description}</p>
              </div>
              {t.core ? (
                <Badge tone="green">Activa</Badge>
              ) : (
                <ActionForm action={toggleTool} hideSubmit className="flex items-center">
                  <input type="hidden" name="tool" value={t.key} />
                  <input type="hidden" name="enabled" value={on ? "0" : "1"} />
                  <button className={`rounded-full px-3 py-1 text-xs font-medium ${on ? "bg-green-600 text-white" : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"}`}>
                    {on ? "Activa" : "Inactiva"}
                  </button>
                </ActionForm>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
