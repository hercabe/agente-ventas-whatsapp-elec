// Teléfonos de WhatsApp. YCloud entrega E.164 con "+", a veces sin él.
// Argentina: los móviles en WhatsApp vienen como +549XXXXXXXXXX (con el 9).

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "");
  return digits ? `+${digits}` : "";
}

/** Variantes equivalentes para encontrar un contacto cargado a mano (con/sin 9, con/sin 15). */
export function phoneVariants(raw: string): string[] {
  const p = normalizePhone(raw);
  const out = new Set([p]);
  const m = p.match(/^\+54(9?)(\d{10})$/);
  if (m) {
    out.add(`+549${m[2]}`);
    out.add(`+54${m[2]}`);
  }
  return [...out];
}
