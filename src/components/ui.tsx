import type { ReactNode } from "react";

type Tone = "zinc" | "green" | "amber" | "red" | "blue" | "violet";

const TONES: Record<Tone, string> = {
  zinc: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  green: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  red: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  violet: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
};

export function Badge({ tone = "zinc", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
}

export const QUOTE_ESTADO: Record<string, { label: string; tone: Tone }> = {
  borrador: { label: "Borrador", tone: "zinc" },
  en_cotizacion: { label: "En cotización", tone: "blue" },
  listo_para_aprobar: { label: "Listo para aprobar", tone: "amber" },
  aprobado: { label: "Aprobado (enviando)", tone: "violet" },
  enviado: { label: "Enviado", tone: "green" },
  en_negociacion: { label: "En negociación", tone: "blue" },
  aceptado: { label: "Aceptado", tone: "green" },
  ganado: { label: "Ganado", tone: "green" },
  perdido: { label: "Perdido", tone: "red" },
  descartado: { label: "Descartado", tone: "zinc" },
};

export const REQUEST_ESTADO: Record<string, { label: string; tone: Tone }> = {
  pendiente_cotizar: { label: "Pendiente de cotizar", tone: "amber" },
  en_cotizacion: { label: "En cotización", tone: "blue" },
  cotizado: { label: "Cotizado", tone: "green" },
  descartado: { label: "Descartado", tone: "zinc" },
};

/** Estado de seguimiento del cliente (vista client_overview). El orden es el del embudo. */
export const CLIENT_ESTADO: Record<string, { label: string; tone: Tone }> = {
  calificando: { label: "Calificando", tone: "zinc" },
  sin_pedido: { label: "Sin pedido", tone: "zinc" },
  pendiente_cotizar: { label: "Pendiente de cotizar", tone: "amber" },
  cotizando: { label: "Cotizando", tone: "blue" },
  para_aprobar: { label: "Para aprobar", tone: "amber" },
  esperando_respuesta: { label: "Cotizado – esperando respuesta", tone: "violet" },
  cliente_respondio: { label: "Cliente respondió", tone: "amber" },
  en_negociacion: { label: "En negociación", tone: "blue" },
  aceptado: { label: "Aceptado (por cerrar)", tone: "green" },
  ganado: { label: "Ganado", tone: "green" },
  perdido: { label: "Perdido", tone: "red" },
  sin_actividad: { label: "Sin actividad", tone: "zinc" },
};

export const TIPO_CLIENTE: Record<string, string> = {
  consumidor_final: "Consumidor final",
  empresa: "Empresa",
  electricista: "Electricista",
};

export function EstadoBadge({ map, estado }: { map: Record<string, { label: string; tone: Tone }>; estado: string }) {
  const e = map[estado] ?? { label: estado, tone: "zinc" as Tone };
  return <Badge tone={e.tone}>{e.label}</Badge>;
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-200 dark:border-zinc-800">
      {(title || actions) && (
        <header className="flex items-center justify-between border-b border-zinc-200 px-4 py-2 dark:border-zinc-800">
          <h2 className="text-sm font-semibold">{title}</h2>
          {actions}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

/** "hace 2 h" (render en servidor). */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "recién";
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

export const btn = {
  primary: "rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50",
  secondary: "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800",
  danger: "rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950",
};
