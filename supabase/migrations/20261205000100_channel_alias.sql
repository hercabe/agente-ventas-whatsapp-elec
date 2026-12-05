-- Varios números de WhatsApp: nombre corto por número para identificarlo en el inbox
-- (p. ej. "Mostrador", "Obras"). Lo edita el admin desde Configuración → Integraciones.
alter table public.whatsapp_channels
  add column alias text check (alias is null or char_length(alias) between 1 and 40);

-- La tabla usa grants por columna para authenticated: hay que sumar la nueva.
grant select (alias) on public.whatsapp_channels to authenticated;

-- Plantillas con varios números en distintas cuentas de Meta (WABA): estado por WABA
-- ({ "<waba_id>": "APPROVED", ... }). `status` queda como el estado combinado (APPROVED solo si
-- está aprobada en todas), que es lo que mira el envío.
alter table public.templates
  add column status_by_waba jsonb not null default '{}'::jsonb;
