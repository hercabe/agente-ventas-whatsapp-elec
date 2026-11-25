"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

/**
 * Se suscribe a cambios de Postgres (Supabase Realtime, con RLS) y refresca la ruta.
 * Los datos se siguen leyendo en Server Components: el cliente solo dispara el refresh.
 */
export function RealtimeRefresh({ channel, subscriptions }: { channel: string; subscriptions: { table: string; filter?: string }[] }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = JSON.stringify(subscriptions);

  useEffect(() => {
    const supabase = createClient();
    const subs = JSON.parse(key) as { table: string; filter?: string }[];
    let ch = supabase.channel(channel);
    for (const s of subs) {
      ch = ch.on("postgres_changes", { event: "*", schema: "public", table: s.table, ...(s.filter ? { filter: s.filter } : {}) }, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => router.refresh(), 300);
      });
    }
    ch.subscribe();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      void supabase.removeChannel(ch);
    };
  }, [channel, key, router]);

  return null;
}
