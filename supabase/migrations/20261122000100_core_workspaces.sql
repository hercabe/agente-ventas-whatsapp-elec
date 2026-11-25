-- =============================================================================
-- Core: workspaces, miembros y roles, auditoría y eventos.
-- Multi-tenant preparado: toda tabla de negocio lleva workspace_id + RLS.
-- =============================================================================

create type public.app_role as enum ('admin', 'vendedor', 'viewer');

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  timezone text not null default 'America/Argentina/Buenos_Aires',
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members (user_id, workspace_id);

-- -----------------------------------------------------------------------------
-- is_member(ws, roles): base de todas las policies.
-- security definer para no recursar en la RLS de workspace_members.
-- -----------------------------------------------------------------------------
create function public.is_member(ws uuid, roles public.app_role[] default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members m
    where m.workspace_id = ws
      and m.user_id = (select auth.uid())
      and (roles is null or m.role = any (roles))
  );
$$;
revoke execute on function public.is_member(uuid, public.app_role[]) from public, anon;
grant execute on function public.is_member(uuid, public.app_role[]) to authenticated, service_role;

-- Membresía del usuario actual (v1: una sola). La usan el dashboard y el MCP cotizador.
create function public.get_my_membership()
returns table (workspace_id uuid, workspace_name text, role public.app_role)
language sql
stable
security definer
set search_path = ''
as $$
  select m.workspace_id, w.name, m.role
  from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id
  where m.user_id = (select auth.uid())
  order by m.created_at
$$;
revoke execute on function public.get_my_membership() from public, anon;
grant execute on function public.get_my_membership() to authenticated, service_role;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;

create policy workspaces_select on public.workspaces
  for select to authenticated using (public.is_member(id));
create policy workspaces_update on public.workspaces
  for update to authenticated
  using (public.is_member(id, '{admin}')) with check (public.is_member(id, '{admin}'));

create policy members_select on public.workspace_members
  for select to authenticated using (public.is_member(workspace_id));
create policy members_admin_write on public.workspace_members
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

-- -----------------------------------------------------------------------------
-- audit_log: acciones sensibles (aprobaciones, overrides, cambios de config).
-- Solo inserción; lectura admin. Se escribe desde el servidor (service_role).
-- -----------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null,
  entity text,
  entity_id text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_ws_idx on public.audit_log (workspace_id, created_at desc);
alter table public.audit_log enable row level security;
create policy audit_log_admin_select on public.audit_log
  for select to authenticated using (public.is_member(workspace_id, '{admin}'));
revoke insert, update, delete on public.audit_log from anon, authenticated;

-- -----------------------------------------------------------------------------
-- events: observabilidad general (lotes, envíos, syncs, errores).
-- -----------------------------------------------------------------------------
create table public.events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  type text not null,
  entity text,
  entity_id text,
  level text not null default 'info' check (level in ('debug', 'info', 'warn', 'error')),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index events_ws_idx on public.events (workspace_id, created_at desc);
create index events_type_idx on public.events (workspace_id, type, created_at desc);
alter table public.events enable row level security;
create policy events_select on public.events
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));
revoke insert, update, delete on public.events from anon, authenticated;

-- Las tablas no son accesibles para anon en ningún caso.
revoke all on public.workspaces, public.workspace_members, public.audit_log, public.events from anon;
