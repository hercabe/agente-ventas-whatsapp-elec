import { Suspense } from "react";
import Link from "next/link";
import { getMembership } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { daysAgoIso } from "@/lib/format";
import { Card } from "@/components/ui";

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Inicio</h1>
      <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const m = await getMembership();
  const supabase = await createClient();
  const ws = m.workspaceId;
  const count = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;

  const [pendientes, listos, handoffs, noLeidas, productos, biz, integrations, channels, templates, mcpUse, runs] = await Promise.all([
    count(supabase.from("quote_requests").select("id", { count: "exact", head: true }).eq("workspace_id", ws).in("estado", ["pendiente_cotizar", "en_cotizacion"])),
    count(supabase.from("quotes").select("id", { count: "exact", head: true }).eq("workspace_id", ws).eq("estado", "listo_para_aprobar")),
    count(supabase.from("conversations").select("id", { count: "exact", head: true }).eq("workspace_id", ws).eq("status", "handoff_pendiente")),
    count(supabase.from("conversations").select("id", { count: "exact", head: true }).eq("workspace_id", ws).gt("unread_count", 0)),
    count(supabase.from("products").select("id", { count: "exact", head: true }).eq("workspace_id", ws)),
    supabase.from("business_info").select("data").eq("workspace_id", ws).maybeSingle(),
    supabase.from("integrations").select("provider, status").eq("workspace_id", ws),
    count(supabase.from("whatsapp_channels").select("id", { count: "exact", head: true }).eq("workspace_id", ws)),
    count(supabase.from("templates").select("id", { count: "exact", head: true }).eq("workspace_id", ws).eq("purpose", "presupuesto_listo").eq("status", "APPROVED")),
    count(supabase.from("tool_call_logs").select("id", { count: "exact", head: true }).eq("workspace_id", ws).eq("source", "mcp")),
    supabase.from("agent_runs").select("cost_usd").eq("workspace_id", ws).gte("created_at", daysAgoIso(7)).limit(5000),
  ]);

  const connected = new Set((integrations.data ?? []).filter((i) => i.status === "connected").map((i) => i.provider));
  const b = (biz.data?.data ?? {}) as Record<string, unknown>;
  const costo7d = (runs.data ?? []).reduce((a, r) => a + Number(r.cost_usd ?? 0), 0);
  const isAdmin = m.role === "admin";

  // Onboarding (BRIEF): 7 pasos hasta "agente activo".
  const steps = [
    { done: Boolean(b.nombre && b.horarios), label: "Información del negocio", href: "/settings/negocio" },
    { done: true, label: "Listas de precios (8 listas cargadas; revisá markups, IVA y redondeo)", href: "/settings/precios" },
    { done: productos > 0, label: `Stock y costos (${productos} productos)`, href: "/catalogo" },
    { done: connected.has("ycloud") && channels > 0, label: "Conectar WhatsApp (YCloud) + número", href: "/settings/integraciones" },
    { done: connected.has("openrouter"), label: "OpenRouter (IA del bot)", href: "/settings/integraciones" },
    { done: mcpUse > 0, label: "Primera cotización (pantalla Cotizador o /cotizar en Claude Code)", href: "/cotizador" },
    { done: templates > 0, label: "Template “presupuesto_listo” aprobado (envíos fuera de ventana)", href: "/settings/templates" },
  ];
  const done = steps.filter((s) => s.done).length;

  const kpi = (label: string, value: string | number, href: string, tone = "") => (
    <Link href={href} className={`flex flex-col rounded-lg border border-zinc-200 p-4 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900 ${tone}`}>
      <span className="text-xs uppercase text-zinc-500">{label}</span>
      <span className="text-2xl font-semibold">{value}</span>
    </Link>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {kpi("Pedidos por cotizar", pendientes, "/cotizador")}
        {kpi("Listos para aprobar", listos, "/cotizador", listos ? "border-amber-300" : "")}
        {kpi("Handoffs pendientes", handoffs, "/inbox", handoffs ? "border-red-300" : "")}
        {kpi("Conversaciones sin leer", noLeidas, "/inbox")}
        {isAdmin ? kpi("Costo IA (7 días)", `US$ ${costo7d.toFixed(2)}`, "/settings/logs") : kpi("Presupuestos", "Ver", "/presupuestos")}
      </div>

      {done < steps.length && (
        <Card title={`Puesta en marcha (${done}/${steps.length})`}>
          <ol className="flex flex-col gap-1 text-sm">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className={s.done ? "text-green-600" : "text-zinc-400"}>{s.done ? "✓" : "○"}</span>
                {isAdmin && !s.done ? <Link href={s.href} className="hover:underline">{s.label}</Link> : <span className={s.done ? "text-zinc-500" : ""}>{s.label}</span>}
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}
