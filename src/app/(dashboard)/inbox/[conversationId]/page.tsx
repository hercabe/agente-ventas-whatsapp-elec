import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getMembership, hasRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { computeWindow } from "@/lib/whatsapp/window";
import { STATUS_LABEL, type ConvStatus } from "@/lib/agent/state";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { WindowBadge } from "@/components/window-badge";
import { Badge, TIPO_CLIENTE } from "@/components/ui";
import { Composer } from "./composer";
import { ConvActions } from "./conv-actions";
import { ContactPanel } from "./contact-panel";
import { channelLabel, one, type ChannelLike } from "@/lib/whatsapp/channel-label";
import { MarkRead } from "./mark-read";

export default function ConversationPage({ params }: PageProps<"/inbox/[conversationId]">) {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-zinc-500">Cargando conversación…</p>}>
      <Conversation params={params} />
    </Suspense>
  );
}

type Msg = {
  id: string;
  kind: "message" | "note" | "event";
  direction: "in" | "out" | "internal";
  source: string;
  type: string;
  text: string | null;
  media: { storage_path?: string; mime?: string; filename?: string; status?: string } | null;
  media_text: string | null;
  interactive: { buttons?: { id: string; title: string }[]; title?: string } | null;
  status: string | null;
  error_message: string | null;
  created_at: string;
};

const TICKS: Record<string, string> = { queued: "🕓", accepted: "✓", sent: "✓", delivered: "✓✓", read: "✓✓", failed: "⚠️" };
const SOURCE: Record<string, string> = { bot: "Bot", human_dashboard: "Equipo", human_phone: "Celular", system: "Sistema", customer: "" };

async function Conversation({ params }: { params: PageProps<"/inbox/[conversationId]">["params"] }) {
  const { conversationId } = await params;
  const m = await getMembership();
  const supabase = await createClient();

  const { data: conv } = await supabase
    .from("conversations")
    .select("id, status, ai_enabled, handoff_reason, window_expires_at, unread_count, tags, contacts(id, nombre, profile_name, phone_e164, tipo_cliente, razon_social, cuit, tags, notas), whatsapp_channels(phone_e164, display_name, alias)")
    .eq("id", conversationId)
    .eq("workspace_id", m.workspaceId)
    .maybeSingle();
  if (!conv) notFound();
  const contact = (Array.isArray(conv.contacts) ? conv.contacts[0] : conv.contacts) as Parameters<typeof ContactPanel>[0]["contact"];
  const line = one(conv.whatsapp_channels as ChannelLike | ChannelLike[] | null);

  const [{ data: messages }, { data: quotes }, { data: templates }, { data: requests }] = await Promise.all([
    supabase.from("messages").select("id, kind, direction, source, type, text, media, media_text, interactive, status, error_message, created_at").eq("conversation_id", conversationId).order("created_at", { ascending: true }).limit(500),
    supabase.from("quotes").select("id, numero, estado, total, created_at").eq("contact_id", contact.id).order("created_at", { ascending: false }).limit(10),
    supabase.from("templates").select("id, name, purpose, components").eq("workspace_id", m.workspaceId).eq("status", "APPROVED"),
    supabase.from("quote_requests").select("id, estado, renglones, recibido_at").eq("contact_id", contact.id).in("estado", ["pendiente_cotizar", "en_cotizacion", "cotizado"]).limit(3),
  ]);

  // URLs firmadas de la media (Storage privado, RLS por workspace).
  const paths = ((messages ?? []) as Msg[]).map((x) => x.media?.storage_path).filter((p): p is string => Boolean(p));
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabase.storage.from("wa-media").createSignedUrls(paths, 3600);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }

  const canWrite = hasRole(m, ["admin", "vendedor"]);
  const windowOpen = computeWindow(conv.window_expires_at).open;
  const tpls = (templates ?? []).map((t) => {
    const body = ((t.components as { type: string; text?: string }[]) ?? []).find((c) => c.type?.toUpperCase() === "BODY")?.text ?? "";
    return { id: t.id, name: t.name, purpose: t.purpose, preview: body, variables: (body.match(/\{\{\d+\}\}/g) ?? []).length };
  });

  return (
    <div className="flex min-h-0 flex-1">
      <RealtimeRefresh
        channel={`conv-${conversationId}`}
        subscriptions={[
          { table: "messages", filter: `conversation_id=eq.${conversationId}` },
          { table: "conversations", filter: `id=eq.${conversationId}` },
        ]}
      />
      <MarkRead conversationId={conversationId} unread={conv.unread_count} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2 dark:border-zinc-800">
          <div className="flex flex-col">
            <span className="font-semibold">{contact.razon_social ?? contact.nombre ?? contact.profile_name ?? contact.phone_e164}</span>
            <span className="flex items-center gap-2 text-xs text-zinc-500">
              {contact.phone_e164}
              {contact.tipo_cliente && <Badge>{TIPO_CLIENTE[contact.tipo_cliente]}</Badge>}
              <Badge tone={conv.status === "handoff_pendiente" ? "red" : conv.ai_enabled ? "green" : "zinc"}>
                {STATUS_LABEL[conv.status as ConvStatus] ?? conv.status}{conv.ai_enabled ? " · IA on" : " · IA off"}
              </Badge>
              <WindowBadge expiresAt={conv.window_expires_at} />
              {line && (
                <span title={`Número del negocio: ${line.phone_e164}`}>
                  Escribió a: <span className="font-medium text-zinc-700 dark:text-zinc-300">{channelLabel(line)}</span>
                </span>
              )}
            </span>
          </div>
          {canWrite && <ConvActions conversationId={conversationId} status={conv.status} aiEnabled={conv.ai_enabled} />}
        </header>

        {conv.handoff_reason && conv.status === "handoff_pendiente" && (
          <p className="bg-red-50 px-4 py-1 text-xs text-red-800 dark:bg-red-950 dark:text-red-200">Derivado: {conv.handoff_reason}</p>
        )}
        {(requests ?? []).map((r) => (
          <p key={r.id} className="bg-blue-50 px-4 py-1 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-200">
            Pedido {r.estado.replace("_", " ")} · {(r.renglones as unknown[]).length} renglones ·{" "}
            <Link href={`/cotizador/${r.id}`} className="underline">cotizar</Link>
          </p>
        ))}

        <ol className="flex flex-1 flex-col gap-2 overflow-y-auto bg-zinc-50 p-4 dark:bg-zinc-950">
          {((messages ?? []) as Msg[]).map((msg) => {
            if (msg.kind === "event") {
              return <li key={msg.id} className="self-center rounded bg-zinc-200 px-2 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">{msg.text}</li>;
            }
            if (msg.kind === "note") {
              return (
                <li key={msg.id} className="max-w-[75%] self-center rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-800 dark:bg-amber-950">
                  <span className="text-xs font-medium text-amber-700">Nota interna{msg.source === "bot" ? " (bot)" : ""}</span>
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                </li>
              );
            }
            const out = msg.direction === "out";
            const url = msg.media?.storage_path ? signed.get(msg.media.storage_path) : undefined;
            return (
              <li key={msg.id} className={`max-w-[75%] rounded-lg px-3 py-2 text-sm shadow-sm ${out ? "self-end bg-[#dcf8c6] dark:bg-[#005c4b]" : "self-start bg-white dark:bg-zinc-800"}`}>
                {out && SOURCE[msg.source] && <span className="block text-[10px] font-medium text-zinc-500">{SOURCE[msg.source]}</span>}
                {msg.media && (
                  <div className="mb-1 text-xs">
                    {url && msg.type === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="imagen" className="max-h-60 rounded" /></a>
                    ) : url && msg.type === "audio" ? (
                      <audio controls src={url} className="h-8" />
                    ) : url ? (
                      <a href={url} target="_blank" rel="noreferrer" className="underline">📎 {msg.media.filename ?? msg.type}</a>
                    ) : (
                      <span className="text-zinc-500">[{msg.type}{msg.media.status === "pending" ? " · descargando" : ""}]</span>
                    )}
                  </div>
                )}
                {msg.text && <p className="whitespace-pre-wrap">{msg.text}</p>}
                {msg.media_text && msg.type !== "text" && (
                  <details className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">
                    <summary className="cursor-pointer">{msg.type === "audio" ? "Transcripción" : "Texto leído"}</summary>
                    <p className="whitespace-pre-wrap">{msg.media_text}</p>
                  </details>
                )}
                {msg.interactive?.buttons && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {msg.interactive.buttons.map((b) => <span key={b.id} className="rounded border border-zinc-300 px-2 text-xs">{b.title}</span>)}
                  </div>
                )}
                <span className="mt-0.5 block text-right text-[10px] text-zinc-500">
                  {new Date(msg.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}
                  {out && msg.status && <span className={msg.status === "read" ? "text-blue-500" : ""}> {TICKS[msg.status] ?? msg.status}</span>}
                </span>
                {msg.status === "failed" && msg.error_message && <span className="block text-[10px] text-red-600">{msg.error_message}</span>}
              </li>
            );
          })}
        </ol>

        {canWrite ? (
          <Composer conversationId={conversationId} windowOpen={windowOpen} isAdmin={m.role === "admin"} templates={tpls} />
        ) : (
          <p className="border-t border-zinc-200 p-3 text-xs text-zinc-500 dark:border-zinc-800">Tu rol (viewer) es de solo lectura.</p>
        )}
      </div>
      <ContactPanel
        contact={contact}
        quotes={(quotes ?? []) as Parameters<typeof ContactPanel>[0]["quotes"]}
        canEdit={canWrite}
      />
    </div>
  );
}
