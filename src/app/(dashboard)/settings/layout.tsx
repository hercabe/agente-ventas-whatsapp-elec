import Link from "next/link";

const TABS = [
  { href: "/settings/negocio", label: "Negocio" },
  { href: "/settings/precios", label: "Precios e IVA" },
  { href: "/settings/ia", label: "IA y buffer" },
  { href: "/settings/prompts", label: "Prompts" },
  { href: "/settings/herramientas", label: "Herramientas" },
  { href: "/settings/integraciones", label: "Integraciones" },
  { href: "/settings/templates", label: "Templates" },
  { href: "/settings/equipo", label: "Equipo" },
  { href: "/settings/logs", label: "Logs" },
  { href: "/auth/mfa", label: "Verificación en 2 pasos" },
] as const;

export default function SettingsLayout({ children }: LayoutProps<"/settings">) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Configuración</h1>
      <nav className="flex flex-wrap gap-2 text-sm">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} className="rounded-md border border-zinc-300 px-3 py-1 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
