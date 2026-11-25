-- =============================================================================
-- Disparador de background: pg_cron cada 5 s → kick_tick() → (solo si hay trabajo
-- vencido) pg_net POST a /api/jobs/tick con un secreto compartido.
-- URL y secreto se guardan en Supabase Vault:
--   select vault.create_secret('https://<app>/api/jobs/tick', 'jobs_tick_url');
--   select vault.create_secret('<JOBS_TICK_SECRET>', 'jobs_tick_secret');
-- En entornos sin pg_cron/pg_net (tests PGlite, local sin Docker) esta parte se omite.
-- =============================================================================

create table public.tick_lease (
  id int primary key default 1 check (id = 1),
  locked_until timestamptz not null default now()
);
insert into public.tick_lease (id) values (1) on conflict do nothing;
alter table public.tick_lease enable row level security;
revoke all on public.tick_lease from anon, authenticated;

-- ¿Hay trabajo vencido? (jobs o buffers)
create function public.has_due_work() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.jobs where status = 'pending' and run_at <= now())
      or exists (select 1 from public.jobs where status = 'running' and locked_until < now())
      or exists (select 1 from public.conversation_buffers where status = 'pending' and process_after <= now())
      or exists (select 1 from public.conversation_buffers where status = 'processing' and locked_until < now())
$$;
revoke execute on function public.has_due_work() from public, anon, authenticated;
grant execute on function public.has_due_work() to service_role;

create function public.kick_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  if not public.has_due_work() then return; end if;
  -- Evita disparos solapados: el tick procesa hasta ~45 s.
  update public.tick_lease set locked_until = now() + interval '20 seconds'
   where id = 1 and locked_until < now();
  if not found then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'jobs_tick_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'jobs_tick_secret';
  if v_url is null or v_secret is null then
    raise warning 'kick_tick: faltan jobs_tick_url / jobs_tick_secret en Vault';
    return;
  end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-tick-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
end;
$$;
revoke execute on function public.kick_tick() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net;
    perform cron.unschedule(jobid) from cron.job where jobname = 'jobs-tick';
    perform cron.schedule('jobs-tick', '5 seconds', 'select public.kick_tick()');
    -- Limpieza diaria de webhooks procesados (> 30 días).
    perform cron.unschedule(jobid) from cron.job where jobname = 'webhook-events-cleanup';
    perform cron.schedule('webhook-events-cleanup', '17 4 * * *',
      $q$delete from public.webhook_events where processed_at < now() - interval '30 days'$q$);
  else
    raise notice 'pg_cron/pg_net no disponibles: el tick se dispara externamente (npm run jobs:dev).';
  end if;
end $$;
