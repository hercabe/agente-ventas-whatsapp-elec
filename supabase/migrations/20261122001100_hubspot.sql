-- HubSpot Free: mapeo del pipeline existente y estado de sincronización (una vía + polling).
create table public.hubspot_mappings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  portal_id text,
  pipeline_id text,
  -- {contacto_inicial, presentacion_oferta, negociacion, aprobacion_cierre, ganada, perdida}
  stage_ids jsonb not null default '{}'::jsonb,
  properties_ready boolean not null default false,
  last_deals_poll_at timestamptz,
  updated_at timestamptz not null default now()
);
create trigger hubspot_mappings_updated_at before update on public.hubspot_mappings
  for each row execute function public.set_updated_at();
alter table public.hubspot_mappings enable row level security;
create policy hubspot_mappings_select on public.hubspot_mappings
  for select to authenticated using (public.is_member(workspace_id));
create policy hubspot_mappings_admin_write on public.hubspot_mappings
  for all to authenticated using (public.is_member(workspace_id, '{admin}')) with check (public.is_member(workspace_id, '{admin}'));
revoke all on public.hubspot_mappings from anon;
