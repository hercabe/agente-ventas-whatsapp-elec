-- Fix: los inbound sin media llegaban con media = 'null'::jsonb (JSON null, no SQL NULL)
-- desde ingest_whatsapp_inbound (p_msg -> 'media'). claim_due_buffers lo trataba como
-- "media pendiente" y el lote quedaba esperando hasta el tope de 3 minutos.

-- 1) Normalizar JSON null → SQL NULL al insertar/actualizar mensajes.
create function public.messages_normalize_json_nulls() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.media = 'null'::jsonb then new.media := null; end if;
  if new.interactive = 'null'::jsonb then new.interactive := null; end if;
  return new;
end;
$$;
revoke execute on function public.messages_normalize_json_nulls() from public, anon, authenticated;
create trigger messages_normalize_json_nulls before insert or update on public.messages
  for each row execute function public.messages_normalize_json_nulls();

-- 2) Limpiar los mensajes ya guardados.
update public.messages set media = null where media = 'null'::jsonb;
update public.messages set interactive = null where interactive = 'null'::jsonb;

-- 3) El buffer solo espera media real (objetos), nunca valores JSON null.
create or replace function public.claim_due_buffers(p_limit int default 5, p_lease_seconds int default 120)
returns table (conversation_id uuid, workspace_id uuid, version int, message_ids uuid[])
language sql security definer set search_path = '' as $$
  update public.conversation_buffers b set
    status = 'processing',
    locked_until = now() + make_interval(secs => p_lease_seconds)
  where b.conversation_id in (
    select cb.conversation_id from public.conversation_buffers cb
    where ((cb.status = 'pending' and cb.process_after <= now()) or (cb.status = 'processing' and cb.locked_until < now()))
      and not exists (
        select 1 from public.messages m
        where m.id = any (cb.message_ids)
          and jsonb_typeof(m.media) = 'object'
          and coalesce(m.media ->> 'status', 'pending') in ('pending', 'stored')
          and m.created_at > now() - interval '3 minutes'
      )
    order by cb.process_after
    limit greatest(1, p_limit)
    for update skip locked
  )
  returning b.conversation_id, b.workspace_id, b.version, b.message_ids
$$;
revoke execute on function public.claim_due_buffers(int, int) from public, anon, authenticated;
grant execute on function public.claim_due_buffers(int, int) to service_role;
