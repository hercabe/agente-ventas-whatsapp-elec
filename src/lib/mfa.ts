// MFA obligatorio para admin (la base lo exige también: ver 20261208000300_admin_mfa.sql).
export type Aal = "aal1" | "aal2" | null;

/** true si el rol exige segundo factor y la sesión todavía no lo pasó. */
export function needsMfa(role: string, aal: Aal): boolean {
  return role === "admin" && aal !== "aal2";
}

export const MFA_PATH = "/auth/mfa";
