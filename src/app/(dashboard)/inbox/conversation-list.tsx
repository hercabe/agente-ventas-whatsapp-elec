"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { channelLabel, type ChannelLike } from "@/lib/whatsapp/channel-label";

export type ConversationRow = {
  id: string;
  status: string;
  ai_enabled: boolean;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_direction: string | null;
  unread_count: number;
  tags: string[];
  window_expires_at: string | null;
  channel_id: string;
  contacts: { nombre: string | null; razon_social: string | null; profile_name: string | null; phone_e164: string; tipo_cliente: string | null } | null;
  quote_requests: { estado: string }[] | null;
};

const STATUS: Record<string, string> = {
  ia_activa: "IA",
  humano_activo: "Humano",
  handoff_pendiente: "Handoff",
  esperando_cliente: "Esperando",
  pedido_en_cotizacion: "Cotizando",
  pausada: "Pausada",
  cerrada: "Cerrada",
};
const TIPO: Record<string, string> = { consumidor_final: "Cons. final", empresa: "Empresa", electricista: "Electricista" };

const time = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" });
};

export type ChannelOption = ChannelLike & { id: string };

// Colores fijos por número (en orden de alta) para reconocerlos de un vistazo.
const CHANNEL_TONES = [
  "bg-sky-100 text-sky-800",
  "bg-amber-100 text-amber-800",
  "bg-emerald-100 text-emerald-800",
  "bg-rose-100 text-rose-800",
  "bg-indigo-100 text-indigo-800",
  "bg-teal-100 text-teal-800",
];

export function ConversationList({ rows, channels }: { rows: ConversationRow[]; channels: ChannelOption[] }) {
  const params = useParams<{ conversationId?: string }>();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [tipo, setTipo] = useState("");
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [channel, setChannel] = useState("");
  // Con un solo número no se muestra nada extra: la etiqueta y el filtro aparecen desde el segundo.
  const multi = channels.length > 1;
  const channelInfo = useMemo(
    () => new Map(channels.map((ch, i) => [ch.id, { label: channelLabel(ch), tone: CHANNEL_TONES[i % CHANNEL_TONES.length] }])),
    [channels],
  );

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter((r) => {
      const c = r.contacts;
      if (term && ![c?.nombre, c?.razon_social, c?.profile_name, c?.phone_e164, r.last_message_preview, ...r.tags].some((x) => x?.toLowerCase().includes(term))) return false;
      if (status && r.status !== status) return false;
      if (tipo && c?.tipo_cliente !== tipo) return false;
      if (onlyUnread && !r.unread_count) return false;
      if (channel && r.channel_id !== channel) return false;
      return true;
    });
  }, [rows, q, status, tipo, onlyUnread, channel]);

  const sel = "rounded border border-zinc-300 bg-transparent px-1 py-0.5 text-xs dark:border-zinc-700";
  return (
    <>
      <div className="flex flex-col gap-2 border-b border-zinc-200 p-3 dark:border-zinc-800">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nombre, teléfono, etiqueta…" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
        <div className="flex flex-wrap items-center gap-2">
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={sel}>
            <option value="">Todos los estados</option>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select value={tipo} onChange={(e) => setTipo(e.target.value)} className={sel}>
            <option value="">Todo tipo</option>
            {Object.entries(TIPO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {multi && (
            <select value={channel} onChange={(e) => setChannel(e.target.value)} className={sel} aria-label="Número de WhatsApp">
              <option value="">Todos los números</option>
              {channels.map((ch) => <option key={ch.id} value={ch.id}>{channelLabel(ch)}</option>)}
            </select>
          )}
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} /> No leídos</label>
        </div>
      </div>
      <ul className="flex-1 overflow-y-auto">
        {filtered.map((r) => {
          const c = r.contacts;
          const name = c?.razon_social ?? c?.nombre ?? c?.profile_name ?? c?.phone_e164 ?? "—";
          const pedido = r.quote_requests?.some((x) => ["pendiente_cotizar", "en_cotizacion", "cotizado"].includes(x.estado));
          const active = params.conversationId === r.id;
          const ch = multi ? channelInfo.get(r.channel_id) : undefined;
          return (
            <li key={r.id}>
              <Link href={`/inbox/${r.id}`} className={`flex flex-col gap-0.5 border-b border-zinc-100 px-3 py-2 dark:border-zinc-900 ${active ? "bg-zinc-100 dark:bg-zinc-800" : "hover:bg-zinc-50 dark:hover:bg-zinc-900"}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{name}</span>
                  <span className="shrink-0 text-xs text-zinc-500">{time(r.last_message_at)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-zinc-500">{r.last_message_direction === "out" ? "↪ " : ""}{r.last_message_preview ?? ""}</span>
                  {r.unread_count > 0 && <span className="shrink-0 rounded-full bg-green-600 px-1.5 text-xs text-white">{r.unread_count}</span>}
                </div>
                <div className="flex flex-wrap gap-1 text-[10px]">
                  {ch && <span className={`rounded px-1 font-medium ${ch.tone}`} title="Número por el que escribió">{ch.label}</span>}
                  <span className={`rounded px-1 ${r.status === "handoff_pendiente" ? "bg-red-100 text-red-800" : r.ai_enabled ? "bg-green-100 text-green-800" : "bg-zinc-200 text-zinc-700"}`}>{STATUS[r.status] ?? r.status}{r.ai_enabled ? "" : " · IA off"}</span>
                  {c?.tipo_cliente && <span className="rounded bg-zinc-100 px-1 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">{TIPO[c.tipo_cliente]}</span>}
                  {pedido && <span className="rounded bg-blue-100 px-1 text-blue-800">pedido</span>}
                  {r.tags.slice(0, 2).map((t) => <span key={t} className="rounded bg-violet-100 px-1 text-violet-800">{t}</span>)}
                </div>
              </Link>
            </li>
          );
        })}
        {!filtered.length && <li className="p-4 text-sm text-zinc-500">Sin conversaciones.</li>}
      </ul>
    </>
  );
}
