import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { daysAgoIso, formatDateTime } from "@/lib/format";
import { ActionForm } from "@/components/action-form";
import { Badge, Card } from "@/components/ui";
import { NotAdmin, requireAdminView } from "../admin-only";
import { retryJob } from "./actions";

export default function LogsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
      <Content />
    </Suspense>
  );
}

const LEVEL = { error: "red", warn: "amber", info: "zinc", debug: "zinc" } as const;

async function Content() {
  const { m, isAdmin } = await requireAdminView();
  if (!isAdmin) return <NotAdmin />;
  const supabase = await createClient();
  const since = daysAgoIso(14);
  const [{ data: events }, { data: runs }, { data: tools }, { data: jobs }, { data: audits }] = await Promise.all([
    supabase.from("events").select("id, type, level, entity, entity_id, data, created_at").eq("workspace_id", m.workspaceId).order("created_at", { ascending: false }).limit(100),
    supabase.from("agent_runs").select("kind, model, cost_usd, prompt_tokens, completion_tokens, created_at").eq("workspace_id", m.workspaceId).gte("created_at", since).limit(5000),
    supabase.from("tool_call_logs").select("id, source, tool, ok, ms, output_summary, created_at").eq("workspace_id", m.workspaceId).order("created_at", { ascending: false }).limit(50),
    supabase.from("jobs").select("id, type, status, attempts, last_error, run_at, created_at").eq("workspace_id", m.workspaceId).in("status", ["dead", "failed", "pending", "running"]).order("created_at", { ascending: false }).limit(50),
    supabase.from("audit_log").select("id, action, entity, entity_id, data, created_at").eq("workspace_id", m.workspaceId).order("created_at", { ascending: false }).limit(50),
  ]);

  const byDay = new Map<string, { cost: number; calls: number; tokens: number }>();
  for (const r of runs ?? []) {
    const d = r.created_at.slice(0, 10);
    const cur = byDay.get(d) ?? { cost: 0, calls: 0, tokens: 0 };
    cur.cost += Number(r.cost_usd ?? 0);
    cur.calls++;
    cur.tokens += (r.prompt_tokens ?? 0) + (r.completion_tokens ?? 0);
    byDay.set(d, cur);
  }
  const days = [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  const total = days.reduce((a, [, v]) => a + v.cost, 0);

  return (
    <div className="flex flex-col gap-4">
      <Card title={`Costo de IA (14 días): US$ ${total.toFixed(4)}`}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-zinc-500"><tr><th className="py-1">Día</th><th>Llamadas</th><th>Tokens</th><th>Costo (US$)</th></tr></thead>
          <tbody>{days.map(([d, v]) => <tr key={d} className="border-t border-zinc-100 dark:border-zinc-800"><td className="py-1">{d}</td><td>{v.calls}</td><td>{v.tokens.toLocaleString("es-AR")}</td><td>{v.cost.toFixed(4)}</td></tr>)}</tbody>
        </table>
      </Card>

      <Card title="Cola de jobs (pendientes, en curso y fallidos)">
        <table className="w-full text-xs">
          <thead className="text-left uppercase text-zinc-500"><tr><th className="py-1">Tipo</th><th>Estado</th><th>Intentos</th><th>Próximo</th><th>Error</th><th /></tr></thead>
          <tbody>
            {(jobs ?? []).map((j) => (
              <tr key={j.id} className="border-t border-zinc-100 align-top dark:border-zinc-800">
                <td className="py-1 font-mono">{j.type}</td>
                <td><Badge tone={j.status === "dead" || j.status === "failed" ? "red" : j.status === "running" ? "blue" : "amber"}>{j.status}</Badge></td>
                <td>{j.attempts}</td>
                <td>{formatDateTime(j.run_at)}</td>
                <td className="max-w-md truncate text-red-600" title={j.last_error ?? ""}>{j.last_error}</td>
                <td>{(j.status === "dead" || j.status === "failed") && <ActionForm action={retryJob} hideSubmit><input type="hidden" name="jobId" value={j.id} /><button className="text-green-700">Reintentar</button></ActionForm>}</td>
              </tr>
            ))}
            {!jobs?.length && <tr><td colSpan={6} className="py-2 text-zinc-500">Cola vacía.</td></tr>}
          </tbody>
        </table>
      </Card>

      <Card title="Eventos recientes">
        <ul className="flex flex-col gap-1 text-xs">
          {(events ?? []).map((e) => (
            <li key={e.id} className="flex gap-2">
              <span className="w-28 shrink-0 text-zinc-500">{formatDateTime(e.created_at)}</span>
              <Badge tone={LEVEL[e.level as keyof typeof LEVEL] ?? "zinc"}>{e.type}</Badge>
              <span className="truncate text-zinc-600 dark:text-zinc-400" title={JSON.stringify(e.data)}>{JSON.stringify(e.data)}</span>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Tool calls (bot y mesa de cotización)">
          <ul className="flex flex-col gap-1 text-xs">
            {(tools ?? []).map((t) => (
              <li key={t.id} className="flex gap-2">
                <span className="w-28 shrink-0 text-zinc-500">{formatDateTime(t.created_at)}</span>
                <Badge tone={t.ok ? "green" : "red"}>{t.source}:{t.tool}</Badge>
                <span className="truncate text-zinc-500">{t.ms} ms · {t.output_summary}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Auditoría">
          <ul className="flex flex-col gap-1 text-xs">
            {(audits ?? []).map((a) => (
              <li key={a.id} className="flex gap-2">
                <span className="w-28 shrink-0 text-zinc-500">{formatDateTime(a.created_at)}</span>
                <Badge>{a.action}</Badge>
                <span className="truncate text-zinc-500" title={JSON.stringify(a.data)}>{JSON.stringify(a.data)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
