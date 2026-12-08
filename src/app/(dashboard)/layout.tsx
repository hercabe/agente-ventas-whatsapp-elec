import { Suspense } from "react";
import Link from "next/link";
import { getMembership } from "@/lib/auth";
import { signout } from "@/app/login/actions";

// Navegación del área autenticada. Las secciones se agregan a medida que existen.
const NAV = [
  { href: "/dashboard", label: "Inicio" },
  { href: "/inbox", label: "Inbox" },
  { href: "/clientes", label: "Clientes" },
  { href: "/cotizador", label: "Cotizador" },
  { href: "/presupuestos", label: "Presupuestos" },
  { href: "/catalogo", label: "Catálogo" },
  { href: "/aprendizaje", label: "Aprendizaje técnico" },
  { href: "/settings", label: "Configuración" },
] as const;

const ROLE_LABEL = { admin: "Admin", vendedor: "Vendedor", viewer: "Viewer" } as const;

// Layout del área autenticada. La lectura de sesión vive en <UserMenu>,
// dentro de Suspense, para no bloquear el shell estático ni los {children}.
export default function DashboardLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-zinc-200 px-6 py-3 dark:border-zinc-800">
        <div className="flex items-center gap-6">
          <span className="font-semibold">Agente Ventas WhatsApp</span>
          <nav className="flex gap-4 text-sm">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50">
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
        <Suspense fallback={<span className="text-sm text-zinc-500">…</span>}>
          <UserMenu />
        </Suspense>
      </header>
      <main className="flex flex-1 flex-col p-6">{children}</main>
    </div>
  );
}

async function UserMenu() {
  const m = await getMembership();
  return (
    <form action={signout} className="flex items-center gap-3 text-sm">
      <span className="text-zinc-600 dark:text-zinc-400">
        {m.email} · {m.workspaceName}
      </span>
      <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs font-medium dark:bg-zinc-800">
        {ROLE_LABEL[m.role]}
      </span>
      <button className="rounded-md border border-zinc-300 px-3 py-1 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
        Salir
      </button>
    </form>
  );
}
