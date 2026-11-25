-- =============================================================================
-- Cola de jobs en Postgres (envíos YCloud, sync HubSpot, media, presupuestos).
-- Idempotencia por (workspace_id, idempotency_key). Lease con locked_until para
-- recuperar jobs de workers caídos. Solo service_role opera la cola.
-- =============================================================================

create type public.job_status as enum ('pending', 'running', 'succeeded', 'failed', 'dead', 'cancelled');

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text,
  status public.job_status not null default 'pending',
  attempts int not null default 0,
  max_attempts int not null default 8 check (max_attempts > 0),
  run_at timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index jobs_idempotency_uniq on public.jobs (workspace_id, idempotency_key) where idempotency_key is not null;
create index jobs_due_idx on public.jobs (run_at) where status = 'pending';
create index jobs_running_idx on public.jobs (locked_until) where status = 'running';
create index jobs_ws_idx on public.jobs (workspace_id, created_at desc);
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();

alter table public.jobs enable row level security;
create policy jobs_admin_select on public.jobs
  for select to authenticated using (public.is_member(workspace_id, '{admin}'));
revoke insert, update, delete on public.jobs from anon, authenticated;
revoke all on public.jobs from anon;

-- Encola (idempotente): si la clave ya existe devuelve el job existente.
create function public.enqueue_job(
  p_workspace uuid, p_type text, p_payload jsonb, p_idempotency_key text default null,
  p_run_at timestamptz default now(), p_max_attempts int default 8
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.jobs (workspace_id, type, payload, idempotency_key, run_at, max_attempts)
  values (p_workspace, p_type, coalesce(p_payload, '{}'::jsonb), p_idempotency_key, coalesce(p_run_at, now()), p_max_attempts)
  on conflict (workspace_id, idempotency_key) where idempotency_key is not null do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.jobs where workspace_id = p_workspace and idempotency_key = p_idempotency_key;
  end if;
  return v_id;
end;
$$;

-- Toma hasta p_limit jobs vencidos (o con lease vencido) con SKIP LOCKED.
create function public.claim_jobs(p_limit int default 10, p_lease_seconds int default 120, p_types text[] default null)
returns setof public.jobs
language sql security definer set search_path = '' as $$
  update public.jobs j set
    status = 'running',
    attempts = j.attempts + 1,
    locked_until = now() + make_interval(secs => p_lease_seconds)
  where j.id in (
    select id from public.jobs
    where ((status = 'pending' and run_at <= now()) or (status = 'running' and locked_until < now()))
      and (p_types is null or type = any (p_types))
    order by run_at
    limit greatest(1, p_limit)
    for update skip locked
  )
  returning j.*
$$;

create function public.complete_job(p_job_id uuid, p_result jsonb default null)
returns void
language sql security definer set search_path = '' as $$
  update public.jobs set status = 'succeeded', result = p_result, locked_until = null, finished_at = now(), last_error = null
  where id = p_job_id
$$;

-- Falla: reintenta con backoff exponencial (15s, 30s, 1m, 2m… máx 1h) o pasa a 'dead'.
-- p_retry_in_seconds permite forzar la espera (p.ej. Retry-After de una API).
create function public.fail_job(p_job_id uuid, p_error text, p_retry boolean default true, p_retry_in_seconds int default null)
returns public.job_status
language plpgsql security definer set search_path = '' as $$
declare j public.jobs; v_status public.job_status;
begin
  select * into j from public.jobs where id = p_job_id for update;
  if not found then return null; end if;
  if not p_retry or j.attempts >= j.max_attempts then
    v_status := case when p_retry then 'dead' else 'failed' end;
    update public.jobs set status = v_status, last_error = left(p_error, 4000), locked_until = null, finished_at = now()
    where id = p_job_id;
  else
    v_status := 'pending';
    update public.jobs set
      status = 'pending',
      last_error = left(p_error, 4000),
      locked_until = null,
      run_at = now() + make_interval(secs => coalesce(p_retry_in_seconds, least(3600, 15 * power(2, greatest(j.attempts - 1, 0)))::int))
    where id = p_job_id;
  end if;
  return v_status;
end;
$$;

-- Reprograma un job (p.ej. esperar un webhook antes de reintentar) sin contar como fallo.
create function public.snooze_job(p_job_id uuid, p_seconds int, p_note text default null)
returns void
language sql security definer set search_path = '' as $$
  update public.jobs set status = 'pending', locked_until = null, attempts = greatest(attempts - 1, 0),
    run_at = now() + make_interval(secs => p_seconds), last_error = coalesce(p_note, last_error)
  where id = p_job_id
$$;

create function public.retry_dead_job(p_job_id uuid)
returns void
language sql security definer set search_path = '' as $$
  update public.jobs set status = 'pending', attempts = 0, run_at = now(), finished_at = null
  where id = p_job_id and status in ('dead', 'failed')
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.enqueue_job(uuid, text, jsonb, text, timestamptz, int)',
    'public.claim_jobs(int, int, text[])',
    'public.complete_job(uuid, jsonb)',
    'public.fail_job(uuid, text, boolean, int)',
    'public.snooze_job(uuid, int, text)',
    'public.retry_dead_job(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
