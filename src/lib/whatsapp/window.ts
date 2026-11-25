// Ventana de atención de 24h de Meta, calculada por nosotros (YCloud no la expone).
// Margen de seguridad: la consideramos cerrada unos minutos antes.

export const WINDOW_MARGIN_MS = 5 * 60 * 1000;

export type WindowState = { open: boolean; expiresAt: Date | null; remainingMs: number };

export function computeWindow(
  windowExpiresAt: string | Date | null | undefined,
  now: Date = new Date(),
  marginMs = WINDOW_MARGIN_MS,
): WindowState {
  if (!windowExpiresAt) return { open: false, expiresAt: null, remainingMs: 0 };
  const expiresAt = typeof windowExpiresAt === "string" ? new Date(windowExpiresAt) : windowExpiresAt;
  const remainingMs = expiresAt.getTime() - marginMs - now.getTime();
  return { open: remainingMs > 0, expiresAt, remainingMs: Math.max(0, remainingMs) };
}

export function formatRemaining(ms: number): string {
  if (ms <= 0) return "cerrada";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}
