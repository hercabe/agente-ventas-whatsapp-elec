// Formato para la UI (es-AR).
const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2 });
const num = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 3 });
const dateTime = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Argentina/Buenos_Aires",
});

export const formatMoney = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === "" ? "—" : money.format(Number(n));
export const formatNumber = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === "" ? "—" : num.format(Number(n));
export const formatDateTime = (d: string | Date | null | undefined) =>
  d ? dateTime.format(typeof d === "string" ? new Date(d) : d) : "—";

const dateOnly = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeZone: "UTC" });
/** Fechas YYYY-MM-DD (sin hora) */
export const formatDate = (d: string | null | undefined) => (d ? dateOnly.format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : "—");

/** Fecha de hoy (YYYY-MM-DD) en hora de Argentina. */
export const todayAr = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());

/** ISO de hace N días (para filtros en Server Components). */
export const daysAgoIso = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
