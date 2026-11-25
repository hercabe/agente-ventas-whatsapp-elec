import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type AppRole = "admin" | "vendedor" | "viewer";

export type CurrentUser = {
  id: string;
  email: string | null;
};

export type Membership = CurrentUser & {
  workspaceId: string;
  workspaceName: string;
  role: AppRole;
};

// Data Access Layer: único punto donde se lee y valida la sesión en el servidor.
// Llamar solo desde componentes envueltos en <Suspense> (lee cookies) o desde
// Server Actions / Route Handlers.
export async function getCurrentUser(): Promise<CurrentUser> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();

  if (error || !data?.claims) {
    redirect("/login");
  }

  return {
    id: data.claims.sub,
    email: (data.claims.email as string | undefined) ?? null,
  };
}

// Usuario + workspace + rol. v1 opera un solo negocio: se toma la primera membresía.
// Un usuario autenticado sin membresía no tiene acceso al dashboard.
export async function getMembership(): Promise<Membership> {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_my_membership");
  const row = Array.isArray(data) ? data[0] : undefined;

  if (error || !row) {
    redirect("/auth/sin-acceso");
  }

  return {
    ...user,
    workspaceId: row.workspace_id as string,
    workspaceName: row.workspace_name as string,
    role: row.role as AppRole,
  };
}

export class ForbiddenError extends Error {
  constructor(message = "No tenés permiso para esta acción") {
    super(message);
    this.name = "ForbiddenError";
  }
}

// Para Server Actions: verifica el rol antes de cualquier operación privilegiada.
// La RLS sigue siendo la defensa de fondo; esto da errores claros y protege las
// acciones que usan el cliente admin (secret key).
export async function requireRole(roles: AppRole[]): Promise<Membership> {
  const membership = await getMembership();
  if (!roles.includes(membership.role)) {
    throw new ForbiddenError();
  }
  return membership;
}

export function hasRole(membership: Pick<Membership, "role">, roles: AppRole[]): boolean {
  return roles.includes(membership.role);
}
