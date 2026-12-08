import Link from "next/link";
import { Suspense } from "react";
import { signout } from "@/app/login/actions";
import { getMembershipAnyAal } from "@/lib/auth";
import { safeNextPath } from "@/lib/safe-next";
import { MfaPanel } from "./mfa-panel";

// Verificación en dos pasos (app de códigos / TOTP). Obligatoria para admin:
// getMembership() manda acá a cualquier admin cuya sesión no tenga aal2.
export default function MfaPage({ searchParams }: PageProps<"/auth/mfa">) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <h1 className="text-2xl font-semibold">Verificación en dos pasos</h1>
        <Suspense fallback={<p className="text-sm text-zinc-500">Cargando…</p>}>
          <Content searchParams={searchParams} />
        </Suspense>
        <form action={signout}>
          <button className="text-sm text-zinc-500 underline">Salir</button>
        </form>
      </div>
    </main>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/auth/mfa">["searchParams"] }) {
  const sp = await searchParams;
  const m = await getMembershipAnyAal();
  if (m.role !== "admin") {
    return (
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        La verificación en dos pasos es obligatoria solo para administradores. <Link href="/dashboard" className="underline">Volver al panel</Link>
      </p>
    );
  }
  return <MfaPanel aal={m.aal} agregar={sp.agregar === "1"} next={safeNextPath(sp.next)} />;
}
