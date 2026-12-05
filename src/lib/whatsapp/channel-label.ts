/** Cómo se muestra un número de WhatsApp del negocio en la UI: nombre corto, nombre verificado o teléfono. */
export type ChannelLike = { alias?: string | null; display_name?: string | null; phone_e164: string };

export function channelLabel(ch: ChannelLike | null | undefined): string {
  if (!ch) return "—";
  return ch.alias?.trim() || ch.display_name?.trim() || ch.phone_e164;
}

/** Supabase devuelve las relaciones a-uno como objeto o como array según el tipado: normaliza. */
export function one<T>(v: T | T[] | null | undefined): T | null {
  return (Array.isArray(v) ? v[0] : v) ?? null;
}
