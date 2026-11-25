import Link from "next/link";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-6 text-center">
      <h1 className="text-4xl font-semibold tracking-tight">Agente Ventas WhatsApp</h1>
      <p className="max-w-md text-lg text-zinc-600 dark:text-zinc-400">
        Dashboard SaaS para gestionar tus ventas por WhatsApp.
      </p>
      <Link
        href="/dashboard"
        className="rounded-md bg-green-600 px-5 py-2.5 font-medium text-white hover:bg-green-700"
      >
        Ir al dashboard
      </Link>
    </main>
  );
}
