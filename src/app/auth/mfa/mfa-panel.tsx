"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Aal } from "@/lib/mfa";

type Factor = { id: string; friendly_name?: string };
type Mode =
  | { kind: "loading" }
  | { kind: "challenge"; factors: Factor[] }
  | { kind: "enroll"; factorId: string; qr: string; secret: string }
  | { kind: "done" };

const input = "rounded-md border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900";
const button = "rounded-md bg-green-600 px-4 py-2 font-medium text-white hover:bg-green-700 disabled:opacity-50";

export function MfaPanel({ aal, agregar, next }: { aal: Aal; agregar: boolean; next: string }) {
  const [supabase] = useState(createClient);
  const [mode, setMode] = useState<Mode>({ kind: "loading" });
  const [factorId, setFactorId] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (cancelled) return;
      if (error) return setError(error.message);
      const verified = data.totp as Factor[];

      // Ya verificado y no pidió agregar otro dispositivo.
      if (aal === "aal2" && !agregar) return setMode({ kind: "done" });
      // Tiene la app configurada: pedir el código.
      if (verified.length && aal !== "aal2") {
        setFactorId(verified[0].id);
        return setMode({ kind: "challenge", factors: verified });
      }

      // Activar (primera vez) o agregar otro dispositivo (con sesión aal2).
      // Los intentos de alta que quedaron a medias se borran para poder empezar de nuevo.
      for (const f of data.all.filter((f) => f.status === "unverified")) {
        await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const enrolled = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: `Dispositivo ${verified.length + 1} (${new Date().toISOString().slice(0, 10)})`,
      });
      if (cancelled) return;
      if (enrolled.error) return setError(enrolled.error.message);
      setFactorId(enrolled.data.id);
      setMode({ kind: "enroll", factorId: enrolled.data.id, qr: enrolled.data.totp.qr_code, secret: enrolled.data.totp.secret });
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, aal, agregar]);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setPending(true);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, "") });
    setPending(false);
    if (error) {
      setCode("");
      return setError(error.message.toLowerCase().includes("invalid") ? "Código incorrecto o vencido. Probá con el código que se muestra ahora." : error.message);
    }
    // Navegación completa: el servidor lee la sesión nueva (aal2) desde las cookies.
    window.location.assign(next);
  }

  if (error && mode.kind === "loading") return <p className="text-sm text-red-600">{error}</p>;
  if (mode.kind === "loading") return <p className="text-sm text-zinc-500">Cargando…</p>;
  if (mode.kind === "done") {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <p>Tu sesión ya está verificada.</p>
        <Link href="/auth/mfa?agregar=1" className="underline">Agregar otro dispositivo (recomendado como respaldo)</Link>
        <Link href={next} className="underline">Volver al panel</Link>
      </div>
    );
  }

  const codeForm = (label: string) => (
    <form onSubmit={verify} className="flex flex-col gap-3">
      {mode.kind === "challenge" && mode.factors.length > 1 && (
        <label className="flex flex-col gap-1 text-sm">
          Dispositivo
          <select value={factorId} onChange={(e) => setFactorId(e.target.value)} className={input}>
            {mode.factors.map((f) => (
              <option key={f.id} value={f.id}>{f.friendly_name ?? f.id.slice(0, 8)}</option>
            ))}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm">
        {label}
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]{6,7}"
          maxLength={7}
          required
          autoFocus
          className={`${input} tracking-widest`}
        />
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={pending} className={button}>{pending ? "Verificando…" : "Verificar"}</button>
    </form>
  );

  if (mode.kind === "challenge") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">Abrí tu app de códigos (Google Authenticator, 1Password, Authy…) e ingresá el código de 6 dígitos.</p>
        {codeForm("Código")}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-zinc-600 dark:text-zinc-400">
        {agregar ? "Escaneá este código con el otro dispositivo" : "Como administrador tenés que activar la verificación en dos pasos. Escaneá este código con una app de códigos (Google Authenticator, 1Password, Authy…)"} y escribí el código de 6 dígitos que te muestra.
      </p>
      {/* eslint-disable-next-line @next/next/no-img-element -- QR en data URL (SVG) generado por Supabase */}
      <img src={mode.qr} alt="Código QR para la app de códigos" className="mx-auto h-48 w-48 rounded-md bg-white p-2" />
      <details className="text-zinc-500">
        <summary className="cursor-pointer">¿No podés escanear? Cargá la clave a mano</summary>
        <code className="mt-2 block break-all rounded bg-zinc-100 p-2 text-xs dark:bg-zinc-800">{mode.secret}</code>
      </details>
      {codeForm("Código de la app")}
    </div>
  );
}
