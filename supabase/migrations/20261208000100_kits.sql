-- =============================================================================
-- Kits / combos: "si el cliente pide X, ofrecerle también Y" (p. ej. lámpara →
-- portalámpara). Los arma el admin en Aprendizaje técnico o se aprenden solos
-- cuando el humano agrega un adicional a un renglón en el cotizador.
--
-- Disparador: un texto (palabras clave, normalizadas con normalize_search_text:
-- todas deben aparecer en el renglón) y/o un producto del catálogo.
-- Los kits NO tienen precios: los precios salen siempre de src/lib/pricing.ts.
-- =============================================================================

create table public.product_kits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  nombre text not null check (btrim(nombre) <> ''),
  disparador_texto text,
  disparador_product_id uuid references public.products (id) on delete cascade,
  activo boolean not null default true,
  origen text not null default 'manual' check (origen in ('manual', 'aprendido')),
  usos int not null default 0,
  ultima_vez timestamptz,
  notas text,
  creado_por uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (coalesce(btrim(disparador_texto), '') <> '' or disparador_product_id is not null)
);
create index product_kits_ws_idx on public.product_kits (workspace_id, activo);
create index product_kits_product_idx on public.product_kits (workspace_id, disparador_product_id);
create trigger product_kits_updated_at before update on public.product_kits
  for each row execute function public.set_updated_at();

create table public.product_kit_items (
  kit_id uuid not null references public.product_kits (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  -- Cantidad por cada unidad pedida del producto disparador.
  cantidad numeric(12, 3) not null default 1 check (cantidad > 0),
  nota text,
  orden int not null default 0,
  primary key (kit_id, product_id)
);
create index product_kit_items_ws_idx on public.product_kit_items (workspace_id);

alter table public.product_kits enable row level security;
alter table public.product_kit_items enable row level security;
create policy product_kits_select on public.product_kits
  for select to authenticated using (public.is_member(workspace_id));
create policy product_kits_admin_write on public.product_kits
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));
create policy product_kit_items_select on public.product_kit_items
  for select to authenticated using (public.is_member(workspace_id));
create policy product_kit_items_admin_write on public.product_kit_items
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

grant select, insert, update, delete on public.product_kits, public.product_kit_items to authenticated;
grant select, insert, update, delete on public.product_kits, public.product_kit_items to service_role;

-- -----------------------------------------------------------------------------
-- save_kit: alta/edición atómica de un kit con sus ítems (solo admin).
-- p_items: [{product_id, cantidad, nota?}]
-- -----------------------------------------------------------------------------
create function public.save_kit(
  p_workspace uuid,
  p_id uuid,
  p_nombre text,
  p_disparador_texto text,
  p_disparador_product_id uuid,
  p_activo boolean,
  p_items jsonb,
  p_notas text default null
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_texto text := nullif(public.normalize_search_text(coalesce(p_disparador_texto, '')), '');
  it jsonb;
  v_orden int := 0;
begin
  if not public.is_member(p_workspace, '{admin}') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if coalesce(btrim(p_nombre), '') = '' then raise exception 'Poné un nombre al kit'; end if;
  if v_texto is null and p_disparador_product_id is null then
    raise exception 'El kit necesita un disparador: palabras clave o un producto';
  end if;
  if p_disparador_product_id is not null
     and not exists (select 1 from public.products where id = p_disparador_product_id and workspace_id = p_workspace) then
    raise exception 'Producto disparador inexistente';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El kit necesita al menos un producto adicional';
  end if;

  if p_id is null then
    insert into public.product_kits (workspace_id, nombre, disparador_texto, disparador_product_id, activo, notas, origen)
    values (p_workspace, btrim(p_nombre), v_texto, p_disparador_product_id, coalesce(p_activo, true), nullif(btrim(p_notas), ''), 'manual')
    returning id into v_id;
  else
    update public.product_kits
       set nombre = btrim(p_nombre), disparador_texto = v_texto, disparador_product_id = p_disparador_product_id,
           activo = coalesce(p_activo, true), notas = nullif(btrim(p_notas), '')
     where id = p_id and workspace_id = p_workspace
    returning id into v_id;
    if v_id is null then raise exception 'Kit inexistente'; end if;
    delete from public.product_kit_items where kit_id = v_id;
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    if not exists (select 1 from public.products where id = (it ->> 'product_id')::uuid and workspace_id = p_workspace) then
      raise exception 'Producto inexistente en el kit';
    end if;
    if (it ->> 'product_id')::uuid = p_disparador_product_id then
      raise exception 'Un producto no puede ser adicional de sí mismo';
    end if;
    insert into public.product_kit_items (kit_id, workspace_id, product_id, cantidad, nota, orden)
    values (v_id, p_workspace, (it ->> 'product_id')::uuid, coalesce((it ->> 'cantidad')::numeric, 1),
            nullif(btrim(it ->> 'nota'), ''), v_orden)
    on conflict (kit_id, product_id) do update set cantidad = excluded.cantidad, nota = excluded.nota;
    v_orden := v_orden + 1;
  end loop;
  return v_id;
end;
$$;
revoke execute on function public.save_kit(uuid, uuid, text, text, uuid, boolean, jsonb, text) from public, anon;
grant execute on function public.save_kit(uuid, uuid, text, text, uuid, boolean, jsonb, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- learn_kit_item: aprendizaje desde el cotizador al guardar un borrador.
--  * Con p_kit_id (el humano tildó una sugerencia): suma un uso al kit.
--  * Sin kit (agregó un adicional a mano): lo cuelga del kit aprendido del
--    producto base (lo crea si no existe) para sugerirlo la próxima vez.
-- -----------------------------------------------------------------------------
create function public.learn_kit_item(
  p_workspace uuid,
  p_base_product uuid,
  p_item_product uuid,
  p_cantidad numeric,
  p_kit_id uuid default null
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_kit uuid; v_nombre text;
begin
  if not public.is_member(p_workspace, '{admin,vendedor}') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_base_product = p_item_product then return null; end if;
  if not exists (select 1 from public.products where id = p_item_product and workspace_id = p_workspace) then
    raise exception 'Producto inexistente';
  end if;

  if p_kit_id is not null then
    update public.product_kits set usos = usos + 1, ultima_vez = now()
     where id = p_kit_id and workspace_id = p_workspace
    returning id into v_kit;
    if v_kit is not null then return v_kit; end if;
  end if;

  select descripcion into v_nombre from public.products where id = p_base_product and workspace_id = p_workspace;
  if not found then raise exception 'Producto inexistente'; end if;

  select id into v_kit from public.product_kits
   where workspace_id = p_workspace and disparador_product_id = p_base_product
   order by (origen = 'aprendido') desc, created_at
   limit 1;
  if v_kit is null then
    insert into public.product_kits (workspace_id, nombre, disparador_product_id, origen, usos, ultima_vez)
    values (p_workspace, v_nombre, p_base_product, 'aprendido', 1, now())
    returning id into v_kit;
  else
    update public.product_kits set usos = usos + 1, ultima_vez = now() where id = v_kit;
  end if;

  insert into public.product_kit_items (kit_id, workspace_id, product_id, cantidad, orden)
  values (v_kit, p_workspace, p_item_product, greatest(coalesce(p_cantidad, 1), 0.001),
          (select coalesce(max(orden) + 1, 0) from public.product_kit_items where kit_id = v_kit))
  on conflict (kit_id, product_id) do nothing;
  return v_kit;
end;
$$;
revoke execute on function public.learn_kit_item(uuid, uuid, uuid, numeric, uuid) from public, anon;
grant execute on function public.learn_kit_item(uuid, uuid, uuid, numeric, uuid) to authenticated, service_role;
