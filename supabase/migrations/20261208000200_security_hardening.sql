-- Endurecimiento de seguridad (revisión 2026-12).

-- 1) brand_from_prefixes no verifica membresía: cualquier usuario con sesión podía leer los
--    prefijos de marca de cualquier workspace vía /rest/v1/rpc. Solo la usan el trigger
--    products_fill_brand y apply_brand_prefixes (ambas security definer, corren como owner),
--    así que basta con quitarle EXECUTE a authenticated.
revoke execute on function public.brand_from_prefixes(uuid, text) from public, anon, authenticated;
grant execute on function public.brand_from_prefixes(uuid, text) to service_role;

-- 2) Bucket wa-media: tope de 25 MB y lista blanca de tipos (los de WhatsApp + csv + octet-stream).
--    Mantener en sincronía con src/lib/media/safe-types.ts. Todo lo que no esté en la lista
--    (text/html, image/svg+xml…) la app lo guarda como application/octet-stream.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    update storage.buckets
       set file_size_limit = 26214400,
           allowed_mime_types = array[
             'image/jpeg', 'image/png', 'image/webp',
             'audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg',
             'video/mp4', 'video/3gpp',
             'application/pdf', 'text/plain', 'text/csv',
             'application/msword',
             'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
             'application/vnd.ms-excel',
             'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
             'application/vnd.ms-powerpoint',
             'application/vnd.openxmlformats-officedocument.presentationml.presentation',
             'application/octet-stream'
           ]
     where id = 'wa-media';
  end if;
end $$;
