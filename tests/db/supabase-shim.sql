-- Shim mínimo de Supabase para correr las migraciones en PGlite (tests).
-- Imita: roles anon/authenticated/service_role, schema auth con auth.users y auth.uid(),
-- y extensions schema. NO se aplica en Supabase real (allí ya existe todo esto).

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

create schema if not exists extensions;
grant usage on schema extensions to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  created_at timestamptz not null default now()
);

create function auth.uid() returns uuid
language sql stable as $$
  select nullif(
    coalesce(
      current_setting('request.jwt.claim.sub', true),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid
$$;

create function auth.role() returns text
language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
$$;

create function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.role() to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;

-- Igual que los proyectos NUEVOS de Supabase (verificado en pg_default_acl del
-- proyecto real): las tablas creadas por postgres en public NO dan SELECT/INSERT/
-- UPDATE/DELETE a anon/authenticated/service_role (solo TRUNCATE, REFERENCES,
-- TRIGGER) y las secuencias no dan nada. Las funciones sí quedan ejecutables por
-- PUBLIC (default de Postgres): las migraciones revocan explícitamente donde hace
-- falta. Los permisos de tablas los da la migración explicit_table_grants.
alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated, service_role;
