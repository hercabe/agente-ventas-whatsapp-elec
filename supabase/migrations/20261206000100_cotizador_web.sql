-- =============================================================================
-- Cotizador web (dashboard): sesiones de cotización, marcas por prefijo de código
-- y memoria de alternativas entre marcas ("IA propone, el humano confirma").
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Marca por prefijo de código (p. ej. {"JEL": "Jeluz"}). Si el catálogo/ERP
--    no trae marca, se deduce del código al insertar/actualizar el producto.
-- -----------------------------------------------------------------------------
alter table public.pricing_settings
  add column marca_prefijos jsonb not null default '{}'::jsonb
  check (jsonb_typeof(marca_prefijos) = 'object');

create function public.brand_from_prefixes(p_workspace uuid, p_codigo text)
returns text
language sql stable security definer set search_path = '' as $$
  select kv.value
  from public.pricing_settings ps,
       lateral jsonb_each_text(ps.marca_prefijos) kv
  where ps.workspace_id = p_workspace
    and kv.key <> ''
    and upper(p_codigo) like upper(kv.key) || '%'
  order by length(kv.key) desc
  limit 1
$$;
revoke execute on function public.brand_from_prefixes(uuid, text) from public, anon;
grant execute on function public.brand_from_prefixes(uuid, text) to authenticated, service_role;

create function public.products_fill_brand() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.marca is null or btrim(new.marca) = '' then
    new.marca := public.brand_from_prefixes(new.workspace_id, new.codigo);
  end if;
  return new;
end;
$$;
revoke execute on function public.products_fill_brand() from public, anon, authenticated;
create trigger products_fill_brand before insert or update of codigo, marca on public.products
  for each row execute function public.products_fill_brand();

-- Completa la marca de los productos que no la tienen (tras editar los prefijos).
create function public.apply_brand_prefixes(p_workspace uuid)
returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_member(p_workspace, '{admin}') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  update public.products p
     set marca = public.brand_from_prefixes(p_workspace, p.codigo)
   where p.workspace_id = p_workspace
     and (p.marca is null or btrim(p.marca) = '')
     and public.brand_from_prefixes(p_workspace, p.codigo) is not null;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.apply_brand_prefixes(uuid) from public, anon;
grant execute on function public.apply_brand_prefixes(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Alternativas entre productos (misma función técnica, otra marca).
--    Par no ordenado guardado como (menor, mayor). Se confirma cuando el humano
--    guarda una cotización con esa opción a la vista; se descarta con "no es equivalente".
-- -----------------------------------------------------------------------------
create table public.product_alternatives (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  product_a uuid not null references public.products (id) on delete cascade,
  product_b uuid not null references public.products (id) on delete cascade,
  confirmaciones int not null default 0,
  descartes int not null default 0,
  ultima_vez timestamptz not null default now(),
  actualizado_por uuid references auth.users (id) on delete set null,
  primary key (workspace_id, product_a, product_b),
  check (product_a < product_b)
);
create index product_alternatives_b_idx on public.product_alternatives (workspace_id, product_b);
alter table public.product_alternatives enable row level security;
create policy product_alternatives_select on public.product_alternatives
  for select to authenticated using (public.is_member(workspace_id));
grant select on public.product_alternatives to authenticated;
grant select, insert, update, delete on public.product_alternatives to service_role;

-- p_confirmados / p_descartados: productos que el humano dejó (o descartó) como opción de p_base.
create function public.register_alternatives(p_workspace uuid, p_base uuid, p_confirmados uuid[], p_descartados uuid[])
returns int
language plpgsql security definer set search_path = '' as $$
declare v uuid; n int := 0;
begin
  if not public.is_member(p_workspace, '{admin,vendedor}') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if not exists (select 1 from public.products where id = p_base and workspace_id = p_workspace) then
    raise exception 'Producto inexistente';
  end if;
  foreach v in array coalesce(p_confirmados, '{}') loop
    continue when v = p_base or not exists (select 1 from public.products where id = v and workspace_id = p_workspace);
    insert into public.product_alternatives as a (workspace_id, product_a, product_b, confirmaciones, actualizado_por)
    values (p_workspace, least(p_base, v), greatest(p_base, v), 1, (select auth.uid()))
    on conflict (workspace_id, product_a, product_b)
    do update set confirmaciones = a.confirmaciones + 1, ultima_vez = now(), actualizado_por = (select auth.uid());
    n := n + 1;
  end loop;
  foreach v in array coalesce(p_descartados, '{}') loop
    continue when v = p_base or not exists (select 1 from public.products where id = v and workspace_id = p_workspace);
    insert into public.product_alternatives as a (workspace_id, product_a, product_b, descartes, actualizado_por)
    values (p_workspace, least(p_base, v), greatest(p_base, v), 1, (select auth.uid()))
    on conflict (workspace_id, product_a, product_b)
    do update set descartes = a.descartes + 1, ultima_vez = now(), actualizado_por = (select auth.uid());
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.register_alternatives(uuid, uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.register_alternatives(uuid, uuid, uuid[], uuid[]) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Sesiones del cotizador web: estado de trabajo (propuesta con opciones por
--    renglón, chat con la IA, lista/IVA elegidos). Contiene costos → solo
--    admin/vendedor. Una sola sesión abierta por pedido.
-- -----------------------------------------------------------------------------
create table public.cotizador_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  quote_request_id uuid not null references public.quote_requests (id) on delete cascade,
  estado text not null default 'abierta' check (estado in ('abierta', 'guardada', 'descartada')),
  propuesta jsonb not null default '{}'::jsonb,
  chat jsonb not null default '[]'::jsonb,
  price_list_id uuid references public.price_lists (id) on delete set null,
  iva_modo public.iva_modo,
  condiciones text,
  notas text,
  quote_id uuid references public.quotes (id) on delete set null,
  costo_ia_usd numeric(12, 6) not null default 0,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index cotizador_sessions_open_uniq on public.cotizador_sessions (quote_request_id) where estado = 'abierta';
create index cotizador_sessions_ws_idx on public.cotizador_sessions (workspace_id, updated_at desc);
create trigger cotizador_sessions_updated_at before update on public.cotizador_sessions
  for each row execute function public.set_updated_at();
alter table public.cotizador_sessions enable row level security;
create policy cotizador_sessions_select on public.cotizador_sessions
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));
create policy cotizador_sessions_insert on public.cotizador_sessions
  for insert to authenticated with check (
    public.is_member(workspace_id, '{admin,vendedor}')
    and exists (select 1 from public.quote_requests r where r.id = quote_request_id and r.workspace_id = cotizador_sessions.workspace_id)
  );
create policy cotizador_sessions_update on public.cotizador_sessions
  for update to authenticated
  using (public.is_member(workspace_id, '{admin,vendedor}'))
  with check (public.is_member(workspace_id, '{admin,vendedor}'));
grant select, insert, update on public.cotizador_sessions to authenticated;
grant select, insert, update, delete on public.cotizador_sessions to service_role;

-- Costo de IA del cotizador en el registro común de llamadas al LLM.
alter table public.agent_runs drop constraint if exists agent_runs_kind_check;
alter table public.agent_runs add constraint agent_runs_kind_check
  check (kind in ('reply', 'analysis', 'vision', 'transcription', 'pdf', 'playground', 'cotizador'));
