-- =============================================================================
-- Motor del bot: buffer con debounce, lotes, configuración del agente,
-- tools activables, prompts versionados (draft/published), info del negocio,
-- registro de corridas (tokens/costo) y notificaciones al equipo.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Configuración del agente (por workspace)
-- -----------------------------------------------------------------------------
create table public.agent_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  buffer_delay_ms int not null default 20000 check (buffer_delay_ms between 3000 and 120000),
  buffer_media_delay_ms int not null default 45000 check (buffer_media_delay_ms between 3000 and 180000),
  buffer_max_wait_ms int not null default 180000 check (buffer_max_wait_ms between 10000 and 600000),
  -- {conversation, analysis, vision, transcription, fallbacks[]}
  models jsonb not null default '{
    "conversation": "openai/gpt-4.1-mini",
    "analysis": "openai/gpt-4.1-mini",
    "vision": "google/gemini-2.5-flash",
    "transcription": "openai/whisper-1",
    "fallbacks": ["google/gemini-2.5-flash"]
  }'::jsonb,
  handoff_message text not null default 'Gracias, en breve te responde alguien del equipo.',
  auto_pause_on_phone_reply boolean not null default true,
  max_tool_steps int not null default 4 check (max_tool_steps between 1 and 8),
  updated_at timestamptz not null default now()
);
create trigger agent_settings_updated_at before update on public.agent_settings
  for each row execute function public.set_updated_at();

create table public.agent_tools (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  tool_key text not null,
  enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, tool_key)
);

create table public.business_info (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  -- {nombre, rubro, horarios, direccion, zona_envio, costo_envio_texto, formas_pago[], politicas, marcas[], faqs[{p,r}],
  --  tono, puede_prometer, no_puede_prometer}
  data jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.prompts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  key text not null check (key in ('global', 'onboarding', 'pedido', 'general')),
  created_at timestamptz not null default now(),
  unique (workspace_id, key)
);

create table public.prompt_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  prompt_id uuid not null references public.prompts (id) on delete cascade,
  version int not null,
  content text not null,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_by uuid references auth.users (id) on delete set null,
  published_by uuid references auth.users (id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (prompt_id, version)
);
create unique index prompt_versions_one_published on public.prompt_versions (prompt_id) where status = 'published';

-- Publicar una versión: archiva la publicada anterior, atómico.
create function public.publish_prompt_version(p_version_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare v public.prompt_versions;
begin
  select * into v from public.prompt_versions where id = p_version_id for update;
  if not found then raise exception 'Versión inexistente'; end if;
  if not public.is_member(v.workspace_id, '{admin}') then raise exception 'Sin permiso' using errcode = '42501'; end if;
  update public.prompt_versions set status = 'archived' where prompt_id = v.prompt_id and status = 'published';
  update public.prompt_versions set status = 'published', published_by = (select auth.uid()), published_at = now() where id = v.id;
end;
$$;
revoke execute on function public.publish_prompt_version(uuid) from public, anon;
grant execute on function public.publish_prompt_version(uuid) to authenticated, service_role;

-- RLS de configuración: lectura miembros, escritura admin.
alter table public.agent_settings enable row level security;
alter table public.agent_tools enable row level security;
alter table public.business_info enable row level security;
alter table public.prompts enable row level security;
alter table public.prompt_versions enable row level security;
do $$
declare t text;
begin
  foreach t in array array['agent_settings', 'agent_tools', 'business_info', 'prompts', 'prompt_versions'] loop
    execute format('create policy %I on public.%I for select to authenticated using (public.is_member(workspace_id))', t || '_select', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_member(workspace_id, ''{admin}'')) with check (public.is_member(workspace_id, ''{admin}''))', t || '_admin_write', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
-- Publicar solo vía RPC (garantiza una sola publicada).
create policy prompt_versions_no_direct_publish on public.prompt_versions as restrictive
  for insert to authenticated with check (status = 'draft');

-- Defaults de un workspace nuevo (y backfill de los existentes).
create function public.seed_workspace_agent() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.agent_settings (workspace_id) values (new.id) on conflict do nothing;
  insert into public.business_info (workspace_id, data) values (new.id, jsonb_build_object('nombre', new.name)) on conflict do nothing;
  insert into public.prompts (workspace_id, key)
    select new.id, k from unnest(array['global', 'onboarding', 'pedido', 'general']) k
  on conflict do nothing;
  return new;
end;
$$;
revoke execute on function public.seed_workspace_agent() from public, anon, authenticated;
create trigger workspaces_seed_agent after insert on public.workspaces
  for each row execute function public.seed_workspace_agent();
insert into public.agent_settings (workspace_id) select id from public.workspaces on conflict do nothing;
insert into public.business_info (workspace_id, data) select id, jsonb_build_object('nombre', name) from public.workspaces on conflict do nothing;
insert into public.prompts (workspace_id, key)
  select w.id, k from public.workspaces w cross join unnest(array['global', 'onboarding', 'pedido', 'general']) k
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Buffer con debounce por silencio del cliente (BRIEF §2)
-- version: cada mensaje nuevo la incrementa; el procesador solo cierra si no cambió.
-- -----------------------------------------------------------------------------
create table public.conversation_buffers (
  conversation_id uuid primary key references public.conversations (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  version int not null default 0,
  status text not null default 'idle' check (status in ('idle', 'pending', 'processing')),
  process_after timestamptz,
  first_message_at timestamptz,
  message_ids uuid[] not null default '{}',
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
create index conversation_buffers_due_idx on public.conversation_buffers (process_after) where status = 'pending';
alter table public.conversation_buffers enable row level security;
revoke all on public.conversation_buffers from anon, authenticated;

create table public.message_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_ids uuid[] not null,
  combined_text text,
  analysis jsonb,
  outcome text,
  created_at timestamptz not null default now()
);
create index message_batches_conv_idx on public.message_batches (conversation_id, created_at desc);
alter table public.message_batches enable row level security;
create policy message_batches_select on public.message_batches
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));
revoke insert, update, delete on public.message_batches from anon, authenticated;

create function public.bump_buffer(p_conversation_id uuid, p_message_id uuid, p_has_media boolean default false)
returns table (version int, process_after timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  c public.conversations;
  s public.agent_settings;
  v_delay interval;
  v_max interval;
begin
  select * into c from public.conversations where id = p_conversation_id;
  if not found then raise exception 'Conversación inexistente'; end if;
  select * into s from public.agent_settings where workspace_id = c.workspace_id;
  v_delay := make_interval(secs => (case when p_has_media then coalesce(s.buffer_media_delay_ms, 45000)
                                         else coalesce(s.buffer_delay_ms, 20000) end) / 1000.0);
  v_max := make_interval(secs => coalesce(s.buffer_max_wait_ms, 180000) / 1000.0);

  return query
  insert into public.conversation_buffers as b (conversation_id, workspace_id, version, status, process_after, first_message_at, message_ids)
  values (c.id, c.workspace_id, 1, 'pending', now() + v_delay, now(), array[p_message_id])
  on conflict (conversation_id) do update set
    version = b.version + 1,
    status = case when b.status = 'processing' then 'processing' else 'pending' end,
    first_message_at = case when b.status = 'idle' then now() else b.first_message_at end,
    message_ids = case when b.status = 'idle' then array[p_message_id] else b.message_ids || p_message_id end,
    -- Se reinicia con cada mensaje, pero nunca más allá de first_message_at + max_wait.
    process_after = least(now() + v_delay, (case when b.status = 'idle' then now() else b.first_message_at end) + v_max),
    updated_at = now()
  returning b.version, b.process_after;
end;
$$;

-- Toma buffers vencidos. Espera a que la media del lote esté procesada (máx 3 min).
create function public.claim_due_buffers(p_limit int default 5, p_lease_seconds int default 120)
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
          and m.media is not null
          and coalesce(m.media ->> 'status', 'pending') in ('pending', 'stored')
          and m.created_at > now() - interval '3 minutes'
      )
    order by cb.process_after
    limit greatest(1, p_limit)
    for update skip locked
  )
  returning b.conversation_id, b.workspace_id, b.version, b.message_ids
$$;

-- Cierra el lote: si llegaron mensajes durante el proceso, vuelve a 'pending' con los restantes.
create function public.complete_buffer(p_conversation_id uuid, p_version int, p_processed uuid[])
returns text
language plpgsql security definer set search_path = '' as $$
declare b public.conversation_buffers;
begin
  select * into b from public.conversation_buffers where conversation_id = p_conversation_id for update;
  if not found then return 'missing'; end if;
  if b.version = p_version then
    update public.conversation_buffers set status = 'idle', message_ids = '{}', locked_until = null, process_after = null
    where conversation_id = p_conversation_id;
    return 'idle';
  end if;
  update public.conversation_buffers set
    status = 'pending',
    locked_until = null,
    message_ids = array(select x from unnest(b.message_ids) x where not (x = any (p_processed))),
    first_message_at = now()
  where conversation_id = p_conversation_id;
  return 'pending';
end;
$$;

-- -----------------------------------------------------------------------------
-- Corridas del agente (observabilidad + costo de tokens) y notificaciones
-- -----------------------------------------------------------------------------
create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete cascade,
  batch_id uuid references public.message_batches (id) on delete set null,
  kind text not null default 'reply' check (kind in ('reply', 'analysis', 'vision', 'transcription', 'pdf', 'playground')),
  model text,
  prompt_tokens int,
  completion_tokens int,
  cost_usd numeric(12, 6),
  latency_ms int,
  outcome text,
  guardrail_blocks int not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index agent_runs_ws_idx on public.agent_runs (workspace_id, created_at desc);
alter table public.agent_runs enable row level security;
create policy agent_runs_select on public.agent_runs
  for select to authenticated using (public.is_member(workspace_id, '{admin}'));
revoke insert, update, delete on public.agent_runs from anon, authenticated;

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade, -- null = todo el equipo
  type text not null,
  title text not null,
  body text,
  entity text,
  entity_id text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_ws_idx on public.notifications (workspace_id, created_at desc);
alter table public.notifications enable row level security;
create policy notifications_select on public.notifications
  for select to authenticated using (public.is_member(workspace_id) and (user_id is null or user_id = (select auth.uid())));
create policy notifications_mark_read on public.notifications
  for update to authenticated
  using (public.is_member(workspace_id) and (user_id is null or user_id = (select auth.uid())))
  with check (public.is_member(workspace_id));
revoke insert, delete on public.notifications from anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.bump_buffer(uuid, uuid, boolean)',
    'public.claim_due_buffers(int, int)',
    'public.complete_buffer(uuid, int, uuid[])'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
