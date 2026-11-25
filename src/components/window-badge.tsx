"use client";

import { useEffect, useState } from "react";

const MARGIN = 5 * 60 * 1000;

/** Estado de la ventana de 24 h con cuenta regresiva (mismo margen que el servidor). */
export function WindowBadge({ expiresAt }: { expiresAt: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const remaining = expiresAt ? new Date(expiresAt).getTime() - MARGIN - now : 0;
  if (remaining <= 0) {
    return <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/40 dark:text-red-300">Ventana cerrada · solo templates</span>;
  }
  const h = Math.floor(remaining / 3_600_000);
  const m = Math.floor((remaining % 3_600_000) / 60_000);
  const tone = remaining < 2 * 3_600_000 ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" : "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300";
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${tone}`}>Ventana abierta · {h > 0 ? `${h} h ` : ""}{m} min</span>;
}
