import { getMembership } from "@/lib/auth";

/** Envoltorio: solo admin ve el contenido de configuración. */
export async function requireAdminView() {
  const m = await getMembership();
  return { m, isAdmin: m.role === "admin" };
}

export function NotAdmin() {
  return <p className="text-sm text-zinc-500">Solo un administrador puede ver y editar esta configuración.</p>;
}
