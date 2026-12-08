import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { ActionForm, Field, inputCls } from "@/components/action-form";
import { Badge, Card } from "@/components/ui";
import { channelLabel } from "@/lib/whatsapp/channel-label";
import { saveChannelAlias, saveOpenRouterKey } from "../actions";
import { NotAdmin, requireAdminView } from "../admin-only";

export default function IntegracionesPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
      <Content />
    </Suspense>
  );
}

const STATUS_TONE = { connected: "green", error: "red", disconnected: "zinc" } as const;

async function Content() {
  const { m, isAdmin } = await requireAdminView();
  if (!isAdmin) return <NotAdmin />;
  const supabase = await createClient();
  const [{ data: integrations }, { data: channels }] = await Promise.all([
    supabase.from("integrations").select("provider, meta, status, last_error, updated_at").eq("workspace_id", m.workspaceId),
    supabase.from("whatsapp_channels").select("id, phone_e164, display_name, alias, coexistence, active, created_at").eq("workspace_id", m.workspaceId).order("created_at"),
  ]);
  const by = new Map((integrations ?? []).map((i) => [i.provider, i]));
  const status = (p: string) => {
    const i = by.get(p);
    const s = (i?.status ?? "disconnected") as keyof typeof STATUS_TONE;
    return <Badge tone={STATUS_TONE[s]}>{s === "connected" ? "Conectado" : s === "error" ? "Error" : "No conectado"}</Badge>;
  };

  return (
    <div className="flex flex-col gap-4">
      <Card title="WhatsApp (YCloud)" actions={status("ycloud")}>
        {channels?.length ? (
          <ul className="flex flex-col divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
            {channels.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div className="flex flex-col">
                  <span className="font-medium">{channelLabel(c)}</span>
                  <span className="text-xs text-zinc-500">
                    {c.phone_e164} {c.display_name && `· ${c.display_name}`} {c.coexistence && <Badge>coexistencia</Badge>} {!c.active && <Badge tone="red">inactivo</Badge>}
                  </span>
                </div>
                <ActionForm action={saveChannelAlias} submitLabel="Guardar nombre" className="flex items-end gap-2">
                  <input type="hidden" name="channelId" value={c.id} />
                  <input name="alias" defaultValue={c.alias ?? ""} maxLength={40} placeholder="Nombre corto (ej. Mostrador)" className="w-56 rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900" aria-label={`Nombre corto de ${c.phone_e164}`} />
                </ActionForm>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-500">Sin número conectado.</p>
        )}
        <p className="mt-2 text-xs text-zinc-500">
          El nombre corto identifica cada número en la bandeja de entrada. Para conectar otro número de la misma cuenta de YCloud:
          <code className="ml-1 rounded bg-zinc-100 px-1 font-mono dark:bg-zinc-800">npm run ycloud:connect -- --phone +549… --alias &quot;Obras&quot; [--coexistence]</code>
        </p>
        {by.get("ycloud")?.last_error && <p className="mt-1 text-xs text-red-600">{by.get("ycloud")?.last_error}</p>}
      </Card>

      <Card title="OpenRouter (IA del bot)" actions={status("openrouter")}>
        {by.get("openrouter")?.status === "connected" && (
          <p className="mb-2 text-xs text-zinc-500">
            Key …{String((by.get("openrouter")?.meta as { last4?: string })?.last4 ?? "")} · actualizada {formatDateTime(by.get("openrouter")?.updated_at)}
          </p>
        )}
        <ActionForm action={saveOpenRouterKey} submitLabel="Verificar y guardar">
          <Field label="API key" hint="Se valida contra OpenRouter y se guarda cifrada (AES-256-GCM)."><input name="apiKey" type="password" placeholder="sk-or-v1-…" className={inputCls} autoComplete="off" /></Field>
        </ActionForm>
      </Card>
    </div>
  );
}
