"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * Buscador de clientes que filtra la tabla mientras se escribe: actualiza `?q=`
 * (con una pequeña espera) y conserva el resto de los filtros. La lista se sigue
 * leyendo en el Server Component; acá solo se cambia la URL.
 */
export function LiveSearch({ q, params }: { q: string; params: Record<string, string> }) {
  const router = useRouter();
  const [value, setValue] = useState(q);
  // Búsquedas que mandó este campo: si la URL cambia a otra cosa (p. ej. "Limpiar"), se sincroniza.
  const [enviadas, setEnviadas] = useState<string[]>([q]);
  const [prevQ, setPrevQ] = useState(q);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (q !== prevQ) {
    setPrevQ(q);
    if (!enviadas.includes(q)) {
      setValue(q);
      setEnviadas([q]);
    }
  }

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const go = (text: string) => {
    const t = text.trim();
    setEnviadas((xs) => [...xs.slice(-9), t]);
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v && k !== "q" && k !== "p") u.set(k, v);
    if (t) u.set("q", t);
    const s = u.toString();
    start(() => router.replace(s ? `/clientes?${s}` : "/clientes", { scroll: false }));
  };

  return (
    <div className="relative min-w-64 flex-1">
      <input
        name="q"
        value={value}
        autoComplete="off"
        onChange={(e) => {
          const v = e.target.value;
          setValue(v);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => go(v), 250);
        }}
        placeholder="Buscar por nombre, razón social, teléfono o CUIT"
        className="w-full rounded-md border border-zinc-300 px-3 py-1.5 pr-8 dark:border-zinc-700 dark:bg-zinc-900"
      />
      {pending && <span className="absolute top-1/2 right-2 h-3 w-3 -translate-y-1/2 animate-spin rounded-full border-2 border-zinc-300 border-t-green-600" aria-hidden />}
    </div>
  );
}
