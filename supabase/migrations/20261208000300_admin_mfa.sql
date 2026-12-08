-- MFA obligatorio para admins, aplicado en la base.
-- Una membresía con rol admin solo cuenta si la sesión pasó por el segundo factor (JWT aal = 'aal2').
-- Con contraseña sola (aal1) el admin queda sin acceso a ningún dato vía RLS/RPC: así, quien robe
-- la contraseña no puede usar la API de Supabase directamente, aunque saltee el dashboard.
-- get_my_membership NO cambia: la app necesita saber el rol para mandar al admin a /auth/mfa.
-- vendedor/viewer no cambian. service_role no usa is_member.
create or replace function public.is_member(ws uuid, roles public.app_role[] default null)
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
      and (m.role <> 'admin' or coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2')
  );
$$;
