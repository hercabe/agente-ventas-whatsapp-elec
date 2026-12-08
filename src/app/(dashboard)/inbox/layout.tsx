import { Suspense } from "react";
import { getMembership } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { ConversationList, type ConversationRow } from "./conversation-list";

// Layout tipo WhatsApp Web: lista a la izquierda, conversación a la derecha.
export default function InboxLayout({ children }: LayoutProps<"/inbox">) {
  return (
    <div className="-m-6 flex h-[calc(100vh-57px)] min-h-0">
      <aside className="flex w-80 shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800">
        <Suspense fallback={<p className="p-4 text-sm text-zinc-500">Cargando conversaciones…</p>}>
          <List />
        </Suspense>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">{children}</section>
    </div>
  );
}

async function List() {
  const m = await getMembership();
  const supabase = await createClient();
  const [{ data }, { data: channels }] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, status, ai_enabled, last_message_at, last_message_preview, last_message_direction, unread_count, tags, window_expires_at, channel_id, contacts(nombre, razon_social, profile_name, phone_e164, tipo_cliente), quote_requests(estado)")
      .eq("workspace_id", m.workspaceId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(300),
    supabase.from("whatsapp_channels").select("id, phone_e164, display_name, alias").eq("workspace_id", m.workspaceId).order("created_at"),
  ]);
  return (
    <>
      <RealtimeRefresh channel={`inbox-list-${m.workspaceId}`} subscriptions={[{ table: "conversations", filter: `workspace_id=eq.${m.workspaceId}` }]} />
      <ConversationList rows={(data ?? []) as unknown as ConversationRow[]} channels={channels ?? []} />
    </>
  );
}
