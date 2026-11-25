-- =============================================================================
-- Catálogo, costos, listas de precios y contactos.
-- Costos y markups viven en tablas separadas con RLS admin/vendedor: el viewer
-- (y el bot) nunca los ven. (BRIEF §11, §17)
-- =============================================================================

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;
create extension if not exists vector with schema extensions;

-- updated_at genérico
create function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- unaccent inmutable (necesario para columnas generadas e índices).
create function public.f_unaccent(text) returns text
language sql immutable parallel safe strict set search_path = '' as $$
  select extensions.unaccent('extensions.unaccent'::regdictionary, $1)
$$;

-- Normalización de texto de búsqueda: minúsculas, sin acentos, coma decimal → punto,
-- espacios colapsados. Debe coincidir con src/lib/text/normalize.ts.
create function public.normalize_search_text(t text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(
    regexp_replace(lower(public.f_unaccent(coalesce(t, ''))), '(\d),(\d)', '\1.\2', 'g'),
    '\s+', ' ', 'g'))
$$;

-- -----------------------------------------------------------------------------
-- Contactos (clientes de WhatsApp)
-- -----------------------------------------------------------------------------
create type public.tipo_cliente as enum ('consumidor_final', 'empresa', 'electricista');
create type public.onboarding_step as enum ('needs_name', 'needs_tipo', 'needs_empresa', 'complete');

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  phone_e164 text not null,
  wa_id text,
  nombre text,
  profile_name text,
  tipo_cliente public.tipo_cliente,
  razon_social text,
  cuit text,
  tags text[] not null default '{}',
  notas text,
  onboarding_step public.onboarding_step not null default 'needs_name',
  hubspot_contact_id text,
  hubspot_company_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, phone_e164)
);
create index contacts_ws_nombre_idx on public.contacts using gin (
  public.normalize_search_text(coalesce(nombre, '') || ' ' || coalesce(razon_social, '')) extensions.gin_trgm_ops
);
create trigger contacts_updated_at before update on public.contacts
  for each row execute function public.set_updated_at();

alter table public.contacts enable row level security;
create policy contacts_select on public.contacts
  for select to authenticated using (public.is_member(workspace_id));
create policy contacts_insert on public.contacts
  for insert to authenticated with check (public.is_member(workspace_id, '{admin,vendedor}'));
create policy contacts_update on public.contacts
  for update to authenticated
  using (public.is_member(workspace_id, '{admin,vendedor}'))
  with check (public.is_member(workspace_id, '{admin,vendedor}'));
create policy contacts_delete on public.contacts
  for delete to authenticated using (public.is_member(workspace_id, '{admin}'));

-- -----------------------------------------------------------------------------
-- Productos (v1: tabla de prueba; futuro: caché del ERP)
-- -----------------------------------------------------------------------------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  codigo text not null,
  descripcion text not null,
  marca text,
  categoria text,
  unidad text not null default 'unidad',
  multiplo numeric(14, 3) not null default 1 check (multiplo > 0),
  stock numeric(14, 3) not null default 0,
  stock_actualizado_at timestamptz,
  atributos jsonb not null default '{}'::jsonb,
  search_text text generated always as (
    public.normalize_search_text(
      codigo || ' ' || descripcion || ' ' || coalesce(marca, '') || ' ' || coalesce(categoria, '')
    )
  ) stored,
  search tsvector generated always as (
    to_tsvector('spanish'::regconfig, public.normalize_search_text(
      codigo || ' ' || descripcion || ' ' || coalesce(marca, '') || ' ' || coalesce(categoria, '')
    ))
  ) stored,
  embedding extensions.vector(1536),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, codigo)
);
create index products_search_idx on public.products using gin (search);
create index products_trgm_idx on public.products using gin (search_text extensions.gin_trgm_ops);
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

alter table public.products enable row level security;
create policy products_select on public.products
  for select to authenticated using (public.is_member(workspace_id));
create policy products_admin_write on public.products
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

-- Costos: tabla hermana, solo admin/vendedor.
create table public.product_costs (
  product_id uuid primary key references public.products (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  costo numeric(14, 4) not null check (costo >= 0),
  costo_actualizado_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index product_costs_ws_idx on public.product_costs (workspace_id);
create trigger product_costs_updated_at before update on public.product_costs
  for each row execute function public.set_updated_at();

alter table public.product_costs enable row level security;
create policy product_costs_select on public.product_costs
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));
create policy product_costs_admin_write on public.product_costs
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

-- -----------------------------------------------------------------------------
-- Listas de precios y configuración
-- -----------------------------------------------------------------------------
create table public.price_lists (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  nombre text not null,
  orden int not null,
  markup_pct numeric(7, 2) not null check (markup_pct >= 0),
  aviso_sin_margen boolean not null default false,
  activa boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (workspace_id, orden)
);
create trigger price_lists_updated_at before update on public.price_lists
  for each row execute function public.set_updated_at();

alter table public.price_lists enable row level security;
create policy price_lists_select on public.price_lists
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));
create policy price_lists_admin_write on public.price_lists
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

create table public.pricing_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  iva_pct numeric(5, 2) not null default 21 check (iva_pct >= 0),
  -- {"modo": "none|unidad|decena|centena", "aplicar": "unitario|total"}
  redondeo jsonb not null default '{"modo": "none", "aplicar": "unitario"}'::jsonb,
  validez_dias int not null default 7 check (validez_dias > 0),
  moneda text not null default 'ARS',
  costo_desactualizado_dias int not null default 30,
  condiciones_default text,
  updated_at timestamptz not null default now()
);
create trigger pricing_settings_updated_at before update on public.pricing_settings
  for each row execute function public.set_updated_at();

alter table public.pricing_settings enable row level security;
create policy pricing_settings_select on public.pricing_settings
  for select to authenticated using (public.is_member(workspace_id));
create policy pricing_settings_admin_write on public.pricing_settings
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

-- Defaults de un workspace nuevo: las 8 listas del BRIEF §7 + settings.
create function public.seed_workspace_pricing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.price_lists (workspace_id, nombre, orden, markup_pct, aviso_sin_margen) values
    (new.id, 'Lista 1', 1, 40, false),
    (new.id, 'Lista 2', 2, 50, false),
    (new.id, 'Lista 3', 3, 60, false),
    (new.id, 'Lista 4', 4, 70, false),
    (new.id, 'Lista 5', 5, 15, false),
    (new.id, 'Lista 6', 6, 20, false),
    (new.id, 'Lista 7', 7, 30, false),
    (new.id, 'Lista 8', 8, 0, true)
  on conflict do nothing;
  insert into public.pricing_settings (workspace_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
revoke execute on function public.seed_workspace_pricing() from public, anon, authenticated;
create trigger workspaces_seed_pricing after insert on public.workspaces
  for each row execute function public.seed_workspace_pricing();

-- -----------------------------------------------------------------------------
-- Importaciones de catálogo
-- -----------------------------------------------------------------------------
create table public.catalog_imports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  archivo text,
  filas_total int not null default 0,
  filas_ok int not null default 0,
  errores jsonb not null default '[]'::jsonb,
  creado_por uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.catalog_imports enable row level security;
create policy catalog_imports_admin on public.catalog_imports
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

-- Upsert masivo de productos + costos en una transacción.
-- p_rows: [{codigo, descripcion, marca?, categoria?, unidad?, multiplo?, stock?, costo?, activo?, atributos?}]
-- security invoker: la RLS exige admin (o service_role desde scripts).
create function public.import_products(p_workspace uuid, p_rows jsonb, p_archivo text default null)
returns table (import_id uuid, filas_total int, filas_ok int)
language plpgsql security invoker set search_path = '' as $$
declare
  v_total int := coalesce(jsonb_array_length(p_rows), 0);
  v_ok int := 0;
  v_import uuid;
  r jsonb;
  v_product uuid;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(btrim(r ->> 'codigo'), '') = '' or coalesce(btrim(r ->> 'descripcion'), '') = '' then
      continue;
    end if;
    insert into public.products as p (workspace_id, codigo, descripcion, marca, categoria, unidad, multiplo,
                                      stock, stock_actualizado_at, atributos, activo)
    values (
      p_workspace,
      btrim(r ->> 'codigo'),
      btrim(r ->> 'descripcion'),
      nullif(btrim(r ->> 'marca'), ''),
      nullif(btrim(r ->> 'categoria'), ''),
      coalesce(nullif(btrim(r ->> 'unidad'), ''), 'unidad'),
      coalesce((r ->> 'multiplo')::numeric, 1),
      coalesce((r ->> 'stock')::numeric, 0),
      now(),
      coalesce(r -> 'atributos', '{}'::jsonb),
      coalesce((r ->> 'activo')::boolean, true)
    )
    on conflict (workspace_id, codigo) do update set
      descripcion = excluded.descripcion,
      marca = excluded.marca,
      categoria = excluded.categoria,
      unidad = excluded.unidad,
      multiplo = excluded.multiplo,
      stock = excluded.stock,
      stock_actualizado_at = excluded.stock_actualizado_at,
      atributos = p.atributos || excluded.atributos,
      activo = excluded.activo
    returning p.id into v_product;

    if r ? 'costo' and r ->> 'costo' is not null then
      insert into public.product_costs as c (product_id, workspace_id, costo, costo_actualizado_at)
      values (v_product, p_workspace, (r ->> 'costo')::numeric, now())
      on conflict (product_id) do update set
        costo = excluded.costo,
        costo_actualizado_at = case when c.costo is distinct from excluded.costo
                                    then excluded.costo_actualizado_at else c.costo_actualizado_at end;
    end if;
    v_ok := v_ok + 1;
  end loop;

  insert into public.catalog_imports (workspace_id, archivo, filas_total, filas_ok, creado_por)
  values (p_workspace, p_archivo, v_total, v_ok, (select auth.uid()))
  returning id into v_import;

  return query select v_import, v_total, v_ok;
end;
$$;
revoke execute on function public.import_products(uuid, jsonb, text) from public, anon;
grant execute on function public.import_products(uuid, jsonb, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Búsqueda de productos: full-text (español, sin acentos) + trigramas.
-- security invoker → respeta RLS. No devuelve costos.
-- -----------------------------------------------------------------------------
create function public.search_products(p_workspace uuid, p_q text, p_limit int default 20, p_solo_activos boolean default true)
returns table (
  id uuid, codigo text, descripcion text, marca text, categoria text, unidad text,
  multiplo numeric, stock numeric, activo boolean, score real
)
language sql stable security invoker set search_path = '' as $$
  with q as (
    select public.normalize_search_text(p_q) as norm,
           websearch_to_tsquery('spanish'::regconfig, public.normalize_search_text(p_q)) as tsq
  )
  select p.id, p.codigo, p.descripcion, p.marca, p.categoria, p.unidad, p.multiplo, p.stock, p.activo,
         greatest(
           ts_rank(p.search, q.tsq),
           extensions.word_similarity(q.norm, p.search_text),
           case when p.codigo = btrim(p_q) then 1.0 else 0 end
         )::real as score
  from public.products p, q
  where p.workspace_id = p_workspace
    and (not p_solo_activos or p.activo)
    and (
      p.search @@ q.tsq
      or extensions.word_similarity(q.norm, p.search_text) > 0.3
      or p.codigo = btrim(p_q)
    )
  order by score desc, p.stock desc
  limit greatest(1, least(p_limit, 100))
$$;
revoke execute on function public.search_products(uuid, text, int, boolean) from public, anon;
grant execute on function public.search_products(uuid, text, int, boolean) to authenticated, service_role;

revoke all on public.contacts, public.products, public.product_costs, public.price_lists,
              public.pricing_settings, public.catalog_imports from anon;
