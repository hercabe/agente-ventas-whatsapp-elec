-- =============================================================================
-- Mensajería WhatsApp (YCloud): integraciones cifradas, canales, conversaciones,
-- mensajes, webhooks (dedupe), outbox de envíos y templates.
-- Ventana de 24h: la calculamos nosotros desde el último inbound DEL CLIENTE
-- (los echoes del celular y nuestros envíos no la abren).
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

create type public.integration_provider as enum ('ycloud', 'openrouter', 'hubspot');

-- Tokens cifrados en la app (AES-256-GCM, APP_ENCRYPTION_KEY). meta: datos no secretos.
create table public.integrations (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  provider public.integration_provider not null,
  sealed jsonb, -- {ciphertext, iv, tag, keyVersion}
  meta jsonb not null default '{}'::jsonb,
  status text not null default 'disconnected' check (status in ('connected', 'disconnected', 'error')),
  last_error text,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, provider)
);
alter table public.integrations enable row level security;
-- Solo admin ve estado/meta. El valor sellado nunca se expone a clientes (columna revocada).
create policy integrations_admin_select on public.integrations
  for select to authenticated using (public.is_member(workspace_id, '{admin}'));
revoke all on public.integrations from anon, authenticated;
grant select (workspace_id, provider, meta, status, last_error, updated_at) on public.integrations to authenticated;

create table public.whatsapp_channels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  phone_e164 text not null unique,
  ycloud_waba_id text,
  display_name text,
  webhook_endpoint_id text,
  -- Token aleatorio en la URL del webhook: /api/webhooks/ycloud/<key>
  webhook_endpoint_key text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  webhook_secret_sealed jsonb,
  coexistence boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.whatsapp_channels enable row level security;
create policy whatsapp_channels_select on public.whatsapp_channels
  for select to authenticated using (public.is_member(workspace_id));
revoke all on public.whatsapp_channels from anon, authenticated;
grant select (id, workspace_id, phone_e164, display_name, coexistence, active, created_at) on public.whatsapp_channels to authenticated;

-- -----------------------------------------------------------------------------
-- Conversaciones (state machine BRIEF §3)
-- -----------------------------------------------------------------------------
create type public.conversation_status as enum (
  'ia_activa', 'humano_activo', 'handoff_pendiente', 'esperando_cliente', 'pedido_en_cotizacion', 'pausada', 'cerrada'
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  channel_id uuid not null references public.whatsapp_channels (id) on delete cascade,
  status public.conversation_status not null default 'ia_activa',
  ai_enabled boolean not null default true,
  assigned_to uuid references auth.users (id) on delete set null,
  handoff_reason text,
  last_inbound_at timestamptz,
  window_expires_at timestamptz,
  last_message_at timestamptz,
  last_message_preview text,
  last_message_direction text,
  unread_count int not null default 0,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, contact_id, channel_id)
);
create index conversations_ws_last_idx on public.conversations (workspace_id, last_message_at desc nulls last);
create index conversations_ws_status_idx on public.conversations (workspace_id, status);
create trigger conversations_updated_at before update on public.conversations
  for each row execute function public.set_updated_at();
alter table public.conversations enable row level security;
create policy conversations_select on public.conversations
  for select to authenticated using (public.is_member(workspace_id));
-- Cambios de estado/IA/asignación pasan por Server Actions (admin client tras requireRole).
revoke insert, update, delete on public.conversations from anon, authenticated;

alter table public.quote_requests
  add constraint quote_requests_conversation_fk foreign key (conversation_id)
  references public.conversations (id) on delete set null;

-- -----------------------------------------------------------------------------
-- Mensajes: mensajes reales, notas internas y eventos del sistema en un mismo hilo.
-- -----------------------------------------------------------------------------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  kind text not null default 'message' check (kind in ('message', 'note', 'event')),
  direction text not null check (direction in ('in', 'out', 'internal')),
  source text not null check (source in ('customer', 'bot', 'human_dashboard', 'human_phone', 'system')),
  type text not null default 'text', -- text|image|audio|video|document|sticker|interactive|button|reaction|location|template|unsupported|event|note
  text text,
  media jsonb, -- {ycloud_link, ycloud_media_id, mime, filename, caption, sha256, storage_path, status: pending|stored|failed, size}
  media_text text, -- transcripción / OCR / contenido extraído
  interactive jsonb, -- botones enviados o respuesta {id, title}
  wamid text,
  ycloud_id text,
  status text, -- queued|accepted|sent|delivered|read|failed (salientes)
  error_code text,
  error_message text,
  reply_to_wamid text,
  batch_id uuid,
  outbound_id uuid,
  created_by uuid references auth.users (id) on delete set null,
  sent_at timestamptz, -- hora de WhatsApp (sendTime)
  created_at timestamptz not null default now()
);
create unique index messages_wamid_uniq on public.messages (workspace_id, wamid) where wamid is not null;
create index messages_conv_idx on public.messages (conversation_id, created_at);
create index messages_outbound_idx on public.messages (outbound_id) where outbound_id is not null;
alter table public.messages enable row level security;
create policy messages_select on public.messages
  for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.messages from anon, authenticated;

-- Resumen en la conversación + ventana de 24h (solo inbound del cliente la abre).
create function public.messages_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ts timestamptz := coalesce(new.sent_at, new.created_at);
begin
  if new.kind = 'message' and new.direction = 'in' and new.source = 'customer' then
    update public.conversations set
      last_inbound_at = greatest(coalesce(last_inbound_at, v_ts), v_ts),
      window_expires_at = greatest(coalesce(window_expires_at, v_ts), v_ts + interval '24 hours'),
      last_message_at = greatest(coalesce(last_message_at, v_ts), v_ts),
      last_message_preview = left(coalesce(new.text, new.media_text, '[' || new.type || ']'), 140),
      last_message_direction = 'in',
      unread_count = unread_count + 1,
      status = case when status = 'cerrada' then 'ia_activa'::public.conversation_status else status end
    where id = new.conversation_id;
  elsif new.kind = 'message' and new.direction = 'out' then
    update public.conversations set
      last_message_at = greatest(coalesce(last_message_at, v_ts), v_ts),
      last_message_preview = left(coalesce(new.text, '[' || new.type || ']'), 140),
      last_message_direction = 'out'
    where id = new.conversation_id;
  end if;
  return new;
end;
$$;
revoke execute on function public.messages_after_insert() from public, anon, authenticated;
create trigger messages_after_insert after insert on public.messages
  for each row execute function public.messages_after_insert();

-- -----------------------------------------------------------------------------
-- Webhooks recibidos (dedupe por event.id de YCloud) y outbox de envíos
-- -----------------------------------------------------------------------------
create table public.webhook_events (
  id text primary key,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  channel_id uuid references public.whatsapp_channels (id) on delete set null,
  type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error text
);
create index webhook_events_received_idx on public.webhook_events (received_at);
alter table public.webhook_events enable row level security;
create policy webhook_events_admin_select on public.webhook_events
  for select to authenticated using (public.is_member(workspace_id, '{admin}'));
revoke insert, update, delete on public.webhook_events from anon, authenticated;

create table public.outbound_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  origin text not null check (origin in ('bot', 'human', 'quote', 'clarification', 'system')),
  kind text not null check (kind in ('text', 'interactive', 'media', 'template')),
  payload jsonb not null, -- cuerpo YCloud sin from/to
  idempotency_key text not null,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'unknown', 'failed', 'blocked')),
  block_reason text,
  override_by uuid references auth.users (id) on delete set null,
  override_reason text,
  ycloud_id text,
  wamid text,
  error_code text,
  error_message text,
  attempts int not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (workspace_id, idempotency_key)
);
create index outbound_messages_conv_idx on public.outbound_messages (conversation_id, created_at desc);
alter table public.outbound_messages enable row level security;
create policy outbound_messages_select on public.outbound_messages
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));
revoke insert, update, delete on public.outbound_messages from anon, authenticated;

create table public.templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  language text not null default 'es',
  category text not null default 'UTILITY' check (category in ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  components jsonb not null default '[]'::jsonb,
  purpose text, -- presupuesto_listo | retomar_conversacion | aclaracion_pedido | otro
  status text not null default 'DRAFT', -- DRAFT|PENDING|APPROVED|REJECTED|PAUSED|DISABLED|IN_APPEAL|ARCHIVED|DELETED
  rejection_reason text,
  ycloud_id text,
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, name, language)
);
create trigger templates_updated_at before update on public.templates
  for each row execute function public.set_updated_at();
alter table public.templates enable row level security;
create policy templates_select on public.templates
  for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.templates from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Ingesta atómica de un inbound (llamada desde el webhook con service_role).
-- p_msg (normalizado en TS): {from, profile_name, wamid, ycloud_id, type, text, media, interactive,
--                              reply_to_wamid, sent_at}
-- -----------------------------------------------------------------------------
create function public.ingest_whatsapp_inbound(p_channel_id uuid, p_event_id text, p_event_type text, p_payload jsonb, p_msg jsonb)
returns table (duplicate boolean, workspace_id uuid, contact_id uuid, conversation_id uuid, message_id uuid, new_contact boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  ch public.whatsapp_channels;
  v_contact uuid;
  v_new boolean := false;
  v_conv uuid;
  v_msg uuid;
begin
  select * into ch from public.whatsapp_channels where id = p_channel_id and active;
  if not found then raise exception 'Canal inexistente o inactivo'; end if;

  insert into public.webhook_events (id, workspace_id, channel_id, type, payload)
  values (p_event_id, ch.workspace_id, ch.id, p_event_type, p_payload)
  on conflict (id) do nothing;
  if not found then
    return query select true, ch.workspace_id, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  insert into public.contacts (workspace_id, phone_e164, wa_id, profile_name)
  values (ch.workspace_id, p_msg ->> 'from', p_msg ->> 'from', nullif(p_msg ->> 'profile_name', ''))
  on conflict (workspace_id, phone_e164) do update
    set profile_name = coalesce(excluded.profile_name, public.contacts.profile_name)
  returning id, (xmax = 0) into v_contact, v_new;

  insert into public.conversations (workspace_id, contact_id, channel_id)
  values (ch.workspace_id, v_contact, ch.id)
  on conflict (workspace_id, contact_id, channel_id) do update set updated_at = now()
  returning id into v_conv;

  insert into public.messages (workspace_id, conversation_id, direction, source, type, text, media, interactive,
                               wamid, ycloud_id, reply_to_wamid, sent_at)
  values (ch.workspace_id, v_conv, 'in', 'customer', coalesce(p_msg ->> 'type', 'text'), p_msg ->> 'text',
          p_msg -> 'media', p_msg -> 'interactive', p_msg ->> 'wamid', p_msg ->> 'ycloud_id',
          p_msg ->> 'reply_to_wamid', (p_msg ->> 'sent_at')::timestamptz)
  on conflict (workspace_id, wamid) where wamid is not null do nothing
  returning id into v_msg;

  update public.webhook_events set processed_at = now() where id = p_event_id;
  return query select v_msg is null, ch.workspace_id, v_contact, v_conv, v_msg, v_new;
end;
$$;

-- Echo de mensajes enviados desde la app del celular (coexistencia). No abre la ventana.
create function public.ingest_whatsapp_echo(p_channel_id uuid, p_event_id text, p_event_type text, p_payload jsonb, p_msg jsonb, p_pause_ai boolean default false)
returns table (duplicate boolean, conversation_id uuid, message_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  ch public.whatsapp_channels;
  v_contact uuid;
  v_conv uuid;
  v_msg uuid;
begin
  select * into ch from public.whatsapp_channels where id = p_channel_id and active;
  if not found then raise exception 'Canal inexistente o inactivo'; end if;

  insert into public.webhook_events (id, workspace_id, channel_id, type, payload)
  values (p_event_id, ch.workspace_id, ch.id, p_event_type, p_payload)
  on conflict (id) do nothing;
  if not found then return query select true, null::uuid, null::uuid; return; end if;

  -- Si el wamid ya existe (lo enviamos nosotros por API), no duplicar.
  if exists (select 1 from public.messages where workspace_id = ch.workspace_id and wamid = p_msg ->> 'wamid') then
    update public.webhook_events set processed_at = now() where id = p_event_id;
    return query select true, null::uuid, null::uuid; return;
  end if;

  insert into public.contacts (workspace_id, phone_e164, wa_id)
  values (ch.workspace_id, p_msg ->> 'to', p_msg ->> 'to')
  on conflict (workspace_id, phone_e164) do update set updated_at = now()
  returning id into v_contact;

  insert into public.conversations (workspace_id, contact_id, channel_id)
  values (ch.workspace_id, v_contact, ch.id)
  on conflict (workspace_id, contact_id, channel_id) do update set updated_at = now()
  returning id into v_conv;

  insert into public.messages (workspace_id, conversation_id, direction, source, type, text, media, wamid, ycloud_id, status, sent_at)
  values (ch.workspace_id, v_conv, 'out', 'human_phone', coalesce(p_msg ->> 'type', 'text'), p_msg ->> 'text',
          p_msg -> 'media', p_msg ->> 'wamid', p_msg ->> 'ycloud_id', 'sent', (p_msg ->> 'sent_at')::timestamptz)
  on conflict (workspace_id, wamid) where wamid is not null do nothing
  returning id into v_msg;

  if p_pause_ai then
    update public.conversations set ai_enabled = false, status = 'humano_activo' where id = v_conv and ai_enabled;
  end if;

  update public.webhook_events set processed_at = now() where id = p_event_id;
  return query select v_msg is null, v_conv, v_msg;
end;
$$;

-- Estados de salientes (sent/delivered/read/failed). No retrocede de estado.
create function public.apply_message_status(
  p_event_id text, p_payload jsonb, p_wamid text, p_ycloud_id text, p_external_id text,
  p_status text, p_error_code text, p_error_message text
)
returns table (duplicate boolean, outbound_id uuid, conversation_id uuid, window_closed boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  o public.outbound_messages;
  v_rank_new int := case p_status when 'accepted' then 1 when 'sent' then 2 when 'delivered' then 3 when 'read' then 4 when 'failed' then 5 else 0 end;
  v_window_closed boolean := p_error_code = '131047';
begin
  insert into public.webhook_events (id, type, payload) values (p_event_id, 'whatsapp.message.updated', p_payload)
  on conflict (id) do nothing;
  if not found then return query select true, null::uuid, null::uuid, false; return; end if;

  select * into o from public.outbound_messages
  where (p_external_id is not null and id::text = p_external_id)
     or (p_ycloud_id is not null and ycloud_id = p_ycloud_id)
     or (p_wamid is not null and wamid = p_wamid)
  limit 1;

  if found then
    update public.webhook_events set workspace_id = o.workspace_id where id = p_event_id;
    update public.outbound_messages set
      wamid = coalesce(wamid, p_wamid),
      ycloud_id = coalesce(ycloud_id, p_ycloud_id),
      status = case when p_status = 'failed' then 'failed'
                    when p_status in ('accepted', 'sent', 'delivered', 'read') then 'sent' else status end,
      error_code = coalesce(p_error_code, error_code),
      error_message = coalesce(p_error_message, error_message),
      sent_at = coalesce(sent_at, case when p_status in ('sent', 'delivered', 'read') then now() end)
    where id = o.id;

    update public.messages m set
      wamid = coalesce(m.wamid, p_wamid),
      ycloud_id = coalesce(m.ycloud_id, p_ycloud_id),
      status = case when v_rank_new >= (case m.status when 'accepted' then 1 when 'sent' then 2 when 'delivered' then 3
                                                       when 'read' then 4 when 'failed' then 5 else 0 end)
                    then p_status else m.status end,
      error_code = coalesce(p_error_code, m.error_code),
      error_message = coalesce(p_error_message, m.error_message)
    where m.id = o.message_id;

    if v_window_closed then
      update public.conversations set window_expires_at = least(coalesce(window_expires_at, now()), now())
      where id = o.conversation_id;
      insert into public.events (workspace_id, type, entity, entity_id, level, data)
      values (o.workspace_id, 'whatsapp.window_closed', 'conversation', o.conversation_id::text, 'warn',
              jsonb_build_object('outbound_id', o.id, 'error', p_error_message));
    end if;
    update public.webhook_events set processed_at = now() where id = p_event_id;
    return query select false, o.id, o.conversation_id, v_window_closed;
  else
    -- Mensaje enviado desde fuera del sistema o que todavía no tiene correlación: solo por wamid.
    update public.messages set status = p_status, error_code = coalesce(p_error_code, error_code)
    where wamid = p_wamid;
    update public.webhook_events set processed_at = now() where id = p_event_id;
    return query select false, null::uuid, null::uuid, v_window_closed;
  end if;
end;
$$;

-- Crea el saliente (outbox + mensaje visible 'queued') y encola el job de entrega, atómico.
create function public.create_outbound(
  p_conversation_id uuid, p_origin text, p_kind text, p_payload jsonb, p_idempotency_key text,
  p_preview_text text, p_message_type text, p_source text, p_created_by uuid default null,
  p_override_by uuid default null, p_override_reason text default null, p_interactive jsonb default null
)
returns table (outbound_id uuid, message_id uuid, duplicate boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  c public.conversations;
  v_out uuid;
  v_msg uuid;
begin
  select * into c from public.conversations where id = p_conversation_id;
  if not found then raise exception 'Conversación inexistente'; end if;

  select id, message_id into v_out, v_msg from public.outbound_messages
  where workspace_id = c.workspace_id and idempotency_key = p_idempotency_key;
  if v_out is not null then return query select v_out, v_msg, true; return; end if;

  insert into public.messages (workspace_id, conversation_id, direction, source, type, text, interactive, status, created_by)
  values (c.workspace_id, c.id, 'out', p_source, p_message_type, p_preview_text, p_interactive, 'queued', p_created_by)
  returning id into v_msg;

  insert into public.outbound_messages (workspace_id, conversation_id, message_id, origin, kind, payload, idempotency_key,
                                        override_by, override_reason, created_by)
  values (c.workspace_id, c.id, v_msg, p_origin, p_kind, p_payload, p_idempotency_key, p_override_by, p_override_reason, p_created_by)
  returning id into v_out;

  update public.messages set outbound_id = v_out where id = v_msg;

  perform public.enqueue_job(c.workspace_id, 'whatsapp.send', jsonb_build_object('outboundId', v_out), 'outbound:' || v_out::text, now(), 6);
  return query select v_out, v_msg, false;
end;
$$;

-- Registra un saliente bloqueado por política (visible como evento en el hilo, no se envía).
create function public.record_blocked_outbound(p_conversation_id uuid, p_origin text, p_reason text, p_preview_text text, p_created_by uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.conversations; v_msg uuid;
begin
  select * into c from public.conversations where id = p_conversation_id;
  if not found then raise exception 'Conversación inexistente'; end if;
  insert into public.messages (workspace_id, conversation_id, kind, direction, source, type, text, created_by)
  values (c.workspace_id, c.id, 'event', 'internal', 'system', 'event',
          'Envío bloqueado (' || p_origin || '): ' || p_reason || coalesce(' — "' || left(p_preview_text, 200) || '"', ''), p_created_by)
  returning id into v_msg;
  insert into public.events (workspace_id, type, entity, entity_id, level, data)
  values (c.workspace_id, 'whatsapp.send_blocked', 'conversation', c.id::text, 'warn',
          jsonb_build_object('origin', p_origin, 'reason', p_reason));
  return v_msg;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.ingest_whatsapp_inbound(uuid, text, text, jsonb, jsonb)',
    'public.ingest_whatsapp_echo(uuid, text, text, jsonb, jsonb, boolean)',
    'public.apply_message_status(text, jsonb, text, text, text, text, text, text)',
    'public.create_outbound(uuid, text, text, jsonb, text, text, text, text, uuid, uuid, text, jsonb)',
    'public.record_blocked_outbound(uuid, text, text, text, uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- Bucket privado para media de WhatsApp (solo existe en Supabase real, no en PGlite).
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public) values ('wa-media', 'wa-media', false) on conflict (id) do nothing;
    -- Lectura para miembros del workspace dueño del archivo (path: <workspace_id>/...).
    execute $p$
      create policy wa_media_member_read on storage.objects for select to authenticated
      using (bucket_id = 'wa-media' and public.is_member(((storage.foldername(name))[1])::uuid))
    $p$;
  end if;
end $$;
