import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MFA_PATH, needsMfa, type Aal } from "@/lib/mfa";

export type AppRole = "admin" | "vendedor" | "viewer";

export type CurrentUser = {
  id: string;
  email: string | null;
  /** Nivel de la sesión: aal2 = pasó por el segundo factor (app de códigos). */
  aal: Aal;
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
    aal: (data.claims.aal as Aal | undefined) ?? null,
  };
}

// Usuario + workspace + rol, sin exigir MFA (la usa /auth/mfa para saber si el usuario es admin).
export async function getMembershipAnyAal(): Promise<Membership> {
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

// Usuario + workspace + rol. v1 opera un solo negocio: se toma la primera membresía.
// Un usuario autenticado sin membresía no tiene acceso al dashboard.
// Un admin sin segundo factor va a /auth/mfa (activarlo o ingresar el código).
export async function getMembership(): Promise<Membership> {
  const m = await getMembershipAnyAal();
  if (needsMfa(m.role, m.aal)) redirect(MFA_PATH);
  return m;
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
  // Sin redirect: las Server Actions atrapan errores y muestran el mensaje.
  const membership = await getMembershipAnyAal();
  if (needsMfa(membership.role, membership.aal)) {
    throw new ForbiddenError("Ingresá el código de verificación en dos pasos (recargá la página).");
  }
  if (!roles.includes(membership.role)) {
    throw new ForbiddenError();
  }
  return membership;
}

export function hasRole(membership: Pick<Membership, "role">, roles: AppRole[]): boolean {
  return roles.includes(membership.role);
}
