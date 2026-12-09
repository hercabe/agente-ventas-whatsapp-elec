// Política de contraseñas (la usan /auth/set-password y scripts/invite-user.ts).
// Módulo puro: sin `@/`, sin server-only (lo importa un script con tsx).
//
// Supabase también exige largo mínimo + letras y números (Auth → Email, plan gratuito).
// La verificación de contraseñas filtradas (HaveIBeenPwned) es de pago en Supabase: acá se hace
// con k-anonymity → solo viajan los primeros 5 caracteres del SHA-1; la contraseña nunca sale del servidor.

export const PASSWORD_MIN = 10;
const PASSWORD_MAX = 72; // límite de bcrypt en Supabase Auth

export function passwordProblems(password: string, email?: string | null): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN) problems.push(`Tiene que tener al menos ${PASSWORD_MIN} caracteres.`);
  if (new TextEncoder().encode(password).length > PASSWORD_MAX) problems.push(`Puede tener como máximo ${PASSWORD_MAX} caracteres.`);
  if (!/\p{L}/u.test(password) || !/\p{N}/u.test(password)) problems.push("Tiene que combinar letras y números.");
  const local = email?.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && password.toLowerCase().includes(local)) problems.push("No puede contener tu email.");
  return problems;
}

async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Cuenta cuántas veces apareció la contraseña en filtraciones (0 = no apareció).
 *  null si no se pudo consultar (sin red/timeout): quien llama decide; acá se prefiere no bloquear. */
export async function pwnedCount(password: string, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  try {
    const hash = await sha1Hex(password);
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    for (const line of (await res.text()).split("\n")) {
      const [s, count] = line.trim().split(":");
      if (s === suffix) return Number(count) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}

/** Reglas + filtraciones. Devuelve el primer problema o null si la contraseña sirve. */
export async function checkNewPassword(password: string, email?: string | null, fetchImpl?: typeof fetch): Promise<string | null> {
  const problems = passwordProblems(password, email);
  if (problems.length) return problems.join(" ");
  const n = await pwnedCount(password, fetchImpl);
  if (n && n > 0) return "Esa contraseña apareció en filtraciones de datos de otros sitios: elegí otra.";
  return null;
}
