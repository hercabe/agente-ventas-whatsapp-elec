-- =============================================================================
-- RPCs de la mesa de cotización, aprobación y aprendizaje.
-- Todas las funciones nuevas: revoke de public/anon y grant explícito.
-- =============================================================================

alter table public.quotes add column aprendizaje_revision int;

-- Diff entre dos listas de líneas de revisión (clave: codigo, o descripción si no hay código).
create function public.quote_lines_diff(p_old jsonb, p_new jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  with o as (
    select coalesce(nullif(l ->> 'codigo', ''), l ->> 'descripcion') as k, l
    from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) l
  ), n as (
    select coalesce(nullif(l ->> 'codigo', ''), l ->> 'descripcion') as k, l
    from jsonb_array_elements(coalesce(p_new, '[]'::jsonb)) l
  )
  select jsonb_build_object(
    'agregadas', coalesce((select jsonb_agg(n.l) from n where not exists (select 1 from o where o.k = n.k)), '[]'::jsonb),
    'quitadas', coalesce((select jsonb_agg(o.l) from o where not exists (select 1 from n where n.k = o.k)), '[]'::jsonb),
    'modificadas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'codigo', n.k,
        'descripcion', n.l ->> 'descripcion',
        'cantidad_anterior', (o.l ->> 'cantidad')::numeric, 'cantidad', (n.l ->> 'cantidad')::numeric,
        'precio_anterior', (o.l ->> 'precio_unitario')::numeric, 'precio', (n.l ->> 'precio_unitario')::numeric))
      from n join o on o.k = n.k
      where (o.l ->> 'cantidad')::numeric is distinct from (n.l ->> 'cantidad')::numeric
         or (o.l ->> 'precio_unitario')::numeric is distinct from (n.l ->> 'precio_unitario')::numeric
    ), '[]'::jsonb)
  )
$$;
revoke execute on function public.quote_lines_diff(jsonb, jsonb) from public, anon;
grant execute on function public.quote_lines_diff(jsonb, jsonb) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- take_quote_request: la mesa toma un pedido (estado → en_cotizacion).
-- -----------------------------------------------------------------------------
create function public.take_quote_request(p_request_id uuid)
returns public.quote_request_estado
language plpgsql security definer set search_path = '' as $$
declare r public.quote_requests;
begin
  select * into r from public.quote_requests where id = p_request_id for update;
  if not found then raise exception 'Pedido % no encontrado', p_request_id using errcode = 'P0002'; end if;
  if not public.is_member(r.workspace_id, '{admin,vendedor}') then
    raise exception 'Sin permiso para cotizar' using errcode = '42501';
  end if;
  if r.estado = 'descartado' then raise exception 'El pedido está descartado'; end if;
  if r.estado = 'pendiente_cotizar' then
    update public.quote_requests
       set estado = 'en_cotizacion', tomado_por = (select auth.uid()), tomado_at = now()
     where id = p_request_id;
    return 'en_cotizacion';
  end if;
  return r.estado;
end;
$$;
revoke execute on function public.take_quote_request(uuid) from public, anon;
grant execute on function public.take_quote_request(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- save_quote_draft: ÚNICO camino para que la mesa (Claude) guarde un presupuesto.
-- Fuerza estado 'listo_para_aprobar'. Los precios vienen de calcular_precios()
-- (src/lib/pricing.ts); los costos se toman de la base (no del llamador).
--
-- p_items: [{renglon_id?, renglon_cliente?, texto_normalizado?, product_id?, propuesto_product_id?,
--            codigo?, descripcion?, unidad?, cantidad, precio_unitario, subtotal,
--            sin_stock?, es_alternativa?, confianza?, origen?, dudas?}]
-- p_totales: {neto, iva, total}
-- -----------------------------------------------------------------------------
create function public.save_quote_draft(
  p_request_id uuid,
  p_items jsonb,
  p_price_list_id uuid,
  p_iva_modo public.iva_modo,
  p_totales jsonb,
  p_validez_dias int default null,
  p_condiciones text default null,
  p_notas text default null
)
returns table (quote_id uuid, numero int, revision int)
language plpgsql security definer set search_path = '' as $$
declare
  r public.quote_requests;
  pl public.price_lists;
  ps public.pricing_settings;
  q public.quotes;
  v_numero int;
  v_revision int;
  v_quote_id uuid;
  v_revision_id uuid;
  v_item_id uuid;
  v_neto numeric := (p_totales ->> 'neto')::numeric;
  v_iva numeric := (p_totales ->> 'iva')::numeric;
  v_total numeric := (p_totales ->> 'total')::numeric;
  v_sum numeric;
  v_costo_total numeric;
  v_bajo_costo int;
  v_lineas jsonb;
  v_lineas_costos jsonb;
  v_prev_lineas jsonb;
  v_prev_total numeric;
  v_validez date;
  it jsonb;
  v_orden int := 0;
  v_prod public.products;
  v_costo numeric;
begin
  select * into r from public.quote_requests where id = p_request_id for update;
  if not found then raise exception 'Pedido % no encontrado', p_request_id using errcode = 'P0002'; end if;
  if not public.is_member(r.workspace_id, '{admin,vendedor}') then
    raise exception 'Sin permiso para cotizar' using errcode = '42501';
  end if;
  if r.estado = 'descartado' then raise exception 'El pedido está descartado'; end if;

  select * into pl from public.price_lists where id = p_price_list_id and workspace_id = r.workspace_id and activa;
  if not found then raise exception 'Lista de precios inválida'; end if;
  select * into ps from public.pricing_settings where workspace_id = r.workspace_id;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El presupuesto no tiene líneas';
  end if;
  if v_neto is null or v_iva is null or v_total is null or v_neto < 0 or v_total <= 0 then
    raise exception 'Totales inválidos';
  end if;
  if abs((v_neto + v_iva) - v_total) > 0.011 then
    raise exception 'Totales inconsistentes: neto + IVA ≠ total';
  end if;

  -- Validar líneas: cantidades, precios y que los productos sean del workspace.
  for it in select * from jsonb_array_elements(p_items) loop
    if coalesce((it ->> 'cantidad')::numeric, 0) <= 0 then raise exception 'Cantidad inválida en una línea'; end if;
    if (it ->> 'precio_unitario') is null or (it ->> 'precio_unitario')::numeric < 0 then
      raise exception 'Precio inválido en una línea';
    end if;
    if it ->> 'product_id' is not null and not exists (
      select 1 from public.products p where p.id = (it ->> 'product_id')::uuid and p.workspace_id = r.workspace_id
    ) then raise exception 'Producto % no pertenece al catálogo', it ->> 'product_id'; end if;
    if it ->> 'product_id' is null and coalesce(btrim(it ->> 'descripcion'), '') = '' then
      raise exception 'Línea sin producto ni descripción';
    end if;
  end loop;

  -- Integridad: la suma de subtotales (sin alternativas) coincide con lo mostrado.
  select coalesce(sum((l ->> 'subtotal')::numeric), 0) into v_sum
  from jsonb_array_elements(p_items) l
  where not coalesce((l ->> 'es_alternativa')::boolean, false);
  if p_iva_modo = 'mas_iva' and abs(v_sum - v_neto) > 0.011 then
    raise exception 'La suma de líneas (%) no coincide con el neto (%)', v_sum, v_neto;
  end if;

  v_validez := current_date + coalesce(p_validez_dias, ps.validez_dias, 7);

  select * into q from public.quotes where quote_request_id = p_request_id for update;
  if found then
    if q.estado = 'aprobado' then
      raise exception 'El presupuesto #% está aprobado y pendiente de envío', q.numero;
    elsif q.estado in ('ganado', 'perdido', 'descartado') then
      raise exception 'El presupuesto #% está cerrado (%)', q.numero, q.estado;
    end if;
    v_quote_id := q.id;
    v_numero := q.numero;
    v_revision := q.revision_actual + 1;
    select qr.lineas, qr.total into v_prev_lineas, v_prev_total
      from public.quote_revisions qr where qr.quote_id = q.id and qr.revision = q.revision_actual;
  else
    insert into public.quote_counters as c (workspace_id, last_numero) values (r.workspace_id, 1)
      on conflict (workspace_id) do update set last_numero = c.last_numero + 1
      returning last_numero into v_numero;
    v_revision := 1;
    insert into public.quotes (workspace_id, quote_request_id, contact_id, numero, revision_actual,
                               iva_modo, iva_pct, estado, creado_por)
    values (r.workspace_id, r.id, r.contact_id, v_numero, 1, p_iva_modo, coalesce(ps.iva_pct, 21),
            'en_cotizacion', (select auth.uid()))
    returning id into v_quote_id;
  end if;

  -- Líneas visibles (enriquecidas con el catálogo) y costos (snapshot desde la base).
  select
    jsonb_agg(jsonb_build_object(
      'orden', x.ord,
      'renglon_cliente', x.it ->> 'renglon_cliente',
      'codigo', coalesce(p.codigo, x.it ->> 'codigo'),
      'descripcion', coalesce(nullif(x.it ->> 'descripcion', ''), p.descripcion),
      'unidad', coalesce(nullif(x.it ->> 'unidad', ''), p.unidad),
      'cantidad', (x.it ->> 'cantidad')::numeric,
      'precio_unitario', (x.it ->> 'precio_unitario')::numeric,
      'subtotal', (x.it ->> 'subtotal')::numeric,
      'es_alternativa', coalesce((x.it ->> 'es_alternativa')::boolean, false),
      'sin_stock', coalesce((x.it ->> 'sin_stock')::boolean, false)
    ) order by x.ord),
    jsonb_agg(jsonb_build_object(
      'codigo', coalesce(p.codigo, x.it ->> 'codigo'),
      'costo_unitario', pc.costo,
      'costo_total', round(coalesce(pc.costo, 0) * (x.it ->> 'cantidad')::numeric, 2)
    ) order by x.ord),
    coalesce(sum(round(coalesce(pc.costo, 0) * (x.it ->> 'cantidad')::numeric, 2))
             filter (where not coalesce((x.it ->> 'es_alternativa')::boolean, false)), 0),
    count(*) filter (
      where pc.costo is not null and not coalesce((x.it ->> 'es_alternativa')::boolean, false)
        and (case when p_iva_modo = 'iva_incluido'
                  then (x.it ->> 'precio_unitario')::numeric / (1 + coalesce(ps.iva_pct, 21) / 100)
                  else (x.it ->> 'precio_unitario')::numeric end) < pc.costo)
  into v_lineas, v_lineas_costos, v_costo_total, v_bajo_costo
  from jsonb_array_elements(p_items) with ordinality as x(it, ord)
  left join public.products p on p.id = (x.it ->> 'product_id')::uuid
  left join public.product_costs pc on pc.product_id = p.id;

  insert into public.quote_revisions (workspace_id, quote_id, revision, origen, lineas, price_list_name, iva_modo,
                                      iva_pct, neto, iva, total, validez_hasta, condiciones, diff, notas,
                                      indicaciones_aplicadas, creado_por)
  values (r.workspace_id, v_quote_id, v_revision, 'claude', v_lineas, pl.nombre, p_iva_modo,
          coalesce(ps.iva_pct, 21), v_neto, v_iva, v_total, v_validez, p_condiciones,
          case when v_revision > 1 then public.quote_lines_diff(v_prev_lineas, v_lineas)
                 || jsonb_build_object('total_anterior', v_prev_total, 'total_nuevo', v_total) end,
          p_notas, r.indicaciones_cambio, (select auth.uid()))
  returning id into v_revision_id;

  insert into public.quote_revision_internals (revision_id, workspace_id, markup_pct, costo_total, margen_pct,
                                               lineas_bajo_costo, lineas_costos)
  values (v_revision_id, r.workspace_id, pl.markup_pct, v_costo_total,
          case when v_neto > 0 then round((v_neto - v_costo_total) / v_neto * 100, 2) else 0 end,
          v_bajo_costo, v_lineas_costos);

  delete from public.quote_items where quote_items.quote_id = v_quote_id;
  for it in select * from jsonb_array_elements(p_items) loop
    v_orden := v_orden + 1;
    v_prod := null;
    v_costo := null;
    if it ->> 'product_id' is not null then
      select * into v_prod from public.products where id = (it ->> 'product_id')::uuid;
      select costo into v_costo from public.product_costs where product_id = v_prod.id;
    end if;
    insert into public.quote_items (workspace_id, quote_id, orden, renglon_id, renglon_cliente, texto_normalizado,
                                    propuesto_product_id, product_id, codigo, descripcion, unidad, cantidad,
                                    precio_unitario, subtotal, sin_stock, es_alternativa, confianza, origen, dudas)
    values (
      r.workspace_id, v_quote_id, v_orden, it ->> 'renglon_id', it ->> 'renglon_cliente',
      coalesce(nullif(it ->> 'texto_normalizado', ''), nullif(public.normalize_search_text(it ->> 'renglon_cliente'), '')),
      coalesce((it ->> 'propuesto_product_id')::uuid, (it ->> 'product_id')::uuid),
      (it ->> 'product_id')::uuid,
      coalesce(v_prod.codigo, it ->> 'codigo'),
      coalesce(nullif(it ->> 'descripcion', ''), v_prod.descripcion),
      coalesce(nullif(it ->> 'unidad', ''), v_prod.unidad),
      (it ->> 'cantidad')::numeric,
      (it ->> 'precio_unitario')::numeric,
      (it ->> 'subtotal')::numeric,
      coalesce((it ->> 'sin_stock')::boolean, false),
      coalesce((it ->> 'es_alternativa')::boolean, false),
      (it ->> 'confianza')::public.confianza,
      (it ->> 'origen')::public.item_origen,
      it ->> 'dudas'
    ) returning id into v_item_id;
    insert into public.quote_item_internals (quote_item_id, workspace_id, costo_snapshot, markup_snapshot)
    values (v_item_id, r.workspace_id, v_costo, pl.markup_pct);
  end loop;

  update public.quotes set
    revision_actual = v_revision,
    price_list_id = pl.id,
    price_list_name = pl.nombre,
    iva_modo = p_iva_modo,
    iva_pct = coalesce(ps.iva_pct, 21),
    neto = v_neto, iva = v_iva, total = v_total,
    validez_hasta = v_validez,
    condiciones = p_condiciones,
    pedido_cambios = null,
    estado = 'listo_para_aprobar'
  where id = v_quote_id;

  update public.quote_requests set estado = 'cotizado', indicaciones_cambio = null where id = r.id;

  return query select v_quote_id, v_numero, v_revision;
end;
$$;
revoke execute on function public.save_quote_draft(uuid, jsonb, uuid, public.iva_modo, jsonb, int, text, text) from public, anon;
grant execute on function public.save_quote_draft(uuid, jsonb, uuid, public.iva_modo, jsonb, int, text, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- approve_quote: SOLO service_role (Server Action con requireRole).
-- Congela aprobado_snapshot de la revisión actual. Idempotente por revisión.
-- -----------------------------------------------------------------------------
create function public.approve_quote(p_quote_id uuid, p_revision int, p_user uuid, p_snapshot jsonb)
returns public.quotes
language plpgsql security definer set search_path = '' as $$
declare q public.quotes;
begin
  select * into q from public.quotes where id = p_quote_id for update;
  if not found then raise exception 'Presupuesto no encontrado' using errcode = 'P0002'; end if;
  if q.estado in ('aprobado', 'enviado') and q.aprobado_revision = p_revision then
    return q; -- ya aprobado: idempotente
  end if;
  if q.estado <> 'listo_para_aprobar' then
    raise exception 'El presupuesto #% no está listo para aprobar (estado: %)', q.numero, q.estado;
  end if;
  if q.revision_actual <> p_revision then
    raise exception 'La revisión % ya no es la actual (actual: %)', p_revision, q.revision_actual;
  end if;
  if p_snapshot is null or p_snapshot -> 'lineas' is null then
    raise exception 'Snapshot de aprobación inválido';
  end if;
  update public.quotes set
    estado = 'aprobado', aprobado_por = p_user, aprobado_at = now(),
    aprobado_revision = p_revision, aprobado_snapshot = p_snapshot
  where id = p_quote_id
  returning * into q;
  return q;
end;
$$;
revoke execute on function public.approve_quote(uuid, int, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.approve_quote(uuid, int, uuid, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- apply_learning: al aprobar, cada línea confirma (o crea) su equivalencia; si
-- el humano cambió el producto propuesto, registra la corrección. Idempotente.
-- -----------------------------------------------------------------------------
create function public.apply_learning(p_quote_id uuid, p_user uuid)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  q public.quotes;
  it public.quote_items;
  v_count int := 0;
begin
  select * into q from public.quotes where id = p_quote_id for update;
  if not found or q.aprobado_revision is null then return 0; end if;
  if q.aprendizaje_revision is not distinct from q.aprobado_revision then return 0; end if;

  for it in
    select * from public.quote_items
    where quote_id = p_quote_id and not es_alternativa and product_id is not null
      and coalesce(texto_normalizado, '') <> ''
  loop
    insert into public.product_equivalences as e (workspace_id, texto_normalizado, product_id, confirmaciones,
                                                  ultima_vez, creado_por)
    values (q.workspace_id, it.texto_normalizado, it.product_id, 1, now(), p_user)
    on conflict (workspace_id, texto_normalizado, product_id, coalesce(contact_id, '00000000-0000-0000-0000-000000000000'::uuid))
    do update set confirmaciones = e.confirmaciones + 1, ultima_vez = now();

    if it.propuesto_product_id is not null and it.propuesto_product_id <> it.product_id then
      insert into public.equivalence_corrections (workspace_id, texto_normalizado, propuesto_product_id,
                                                  correcto_product_id, quote_id, origen, por)
      values (q.workspace_id, it.texto_normalizado, it.propuesto_product_id, it.product_id, q.id, 'aprobacion', p_user);
      update public.product_equivalences set correcciones = correcciones + 1
       where workspace_id = q.workspace_id and texto_normalizado = it.texto_normalizado
         and product_id = it.propuesto_product_id and contact_id is null;
    end if;
    v_count := v_count + 1;
  end loop;

  update public.quotes set aprendizaje_revision = q.aprobado_revision where id = q.id;
  return v_count;
end;
$$;
revoke execute on function public.apply_learning(uuid, uuid) from public, anon, authenticated;
grant execute on function public.apply_learning(uuid, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- request_quote_changes ("Volver a la mesa" con indicaciones, v1 sin ERP) y
-- discard_quote: SOLO service_role (Server Actions con requireRole).
-- -----------------------------------------------------------------------------
create function public.request_quote_changes(p_quote_id uuid, p_indicaciones text, p_user uuid)
returns public.quotes
language plpgsql security definer set search_path = '' as $$
declare q public.quotes;
begin
  if coalesce(btrim(p_indicaciones), '') = '' then raise exception 'Indicá qué hay que cambiar'; end if;
  select * into q from public.quotes where id = p_quote_id for update;
  if not found then raise exception 'Presupuesto no encontrado' using errcode = 'P0002'; end if;
  if q.estado in ('aprobado', 'ganado', 'perdido', 'descartado') then
    raise exception 'No se pueden pedir cambios en estado %', q.estado;
  end if;
  update public.quotes set estado = 'en_cotizacion', pedido_cambios = p_indicaciones where id = q.id
    returning * into q;
  update public.quote_requests
     set estado = 'pendiente_cotizar', indicaciones_cambio = p_indicaciones, tomado_por = null, tomado_at = null
   where id = q.quote_request_id;
  return q;
end;
$$;
revoke execute on function public.request_quote_changes(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.request_quote_changes(uuid, text, uuid) to service_role;

create function public.discard_quote(p_quote_id uuid, p_motivo text, p_user uuid)
returns public.quotes
language plpgsql security definer set search_path = '' as $$
declare q public.quotes;
begin
  select * into q from public.quotes where id = p_quote_id for update;
  if not found then raise exception 'Presupuesto no encontrado' using errcode = 'P0002'; end if;
  if q.estado in ('enviado', 'en_negociacion', 'aceptado', 'ganado') then
    raise exception 'Un presupuesto enviado no se descarta: marcalo como perdido';
  end if;
  update public.quotes set estado = 'descartado', motivo_perdida = p_motivo where id = q.id returning * into q;
  update public.quote_requests set estado = 'descartado' where id = q.quote_request_id;
  return q;
end;
$$;
revoke execute on function public.discard_quote(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.discard_quote(uuid, text, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- Equivalencias: búsqueda (invoker) y registro desde la mesa (definer + rol).
-- -----------------------------------------------------------------------------
create function public.search_equivalences(p_workspace uuid, p_texto text, p_contact_id uuid default null, p_limit int default 10)
returns table (
  product_id uuid, codigo text, descripcion text, unidad text, activo boolean, stock numeric,
  texto_normalizado text, confirmaciones int, correcciones int, ultima_vez timestamptz,
  por_cliente boolean, similitud real
)
language sql stable security invoker set search_path = '' as $$
  with q as (select public.normalize_search_text(p_texto) as norm)
  select e.product_id, p.codigo, p.descripcion, p.unidad, p.activo, p.stock,
         e.texto_normalizado, e.confirmaciones, e.correcciones, e.ultima_vez,
         e.contact_id is not null as por_cliente,
         extensions.similarity(e.texto_normalizado, q.norm) as similitud
  from public.product_equivalences e
  join public.products p on p.id = e.product_id
  cross join q
  where e.workspace_id = p_workspace
    and (e.contact_id is null or e.contact_id = p_contact_id)
    and (e.texto_normalizado = q.norm or extensions.similarity(e.texto_normalizado, q.norm) > 0.45)
  order by (e.texto_normalizado = q.norm) desc, (e.contact_id is not null) desc,
           extensions.similarity(e.texto_normalizado, q.norm) desc,
           (e.confirmaciones - 2 * e.correcciones) desc
  limit greatest(1, least(p_limit, 50))
$$;
revoke execute on function public.search_equivalences(uuid, text, uuid, int) from public, anon;
grant execute on function public.search_equivalences(uuid, text, uuid, int) to authenticated, service_role;

create function public.register_equivalence(p_workspace uuid, p_texto text, p_product_id uuid, p_contact_id uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_norm text := public.normalize_search_text(p_texto);
begin
  if not public.is_member(p_workspace, '{admin,vendedor}') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if v_norm = '' then raise exception 'Texto vacío'; end if;
  if not exists (select 1 from public.products where id = p_product_id and workspace_id = p_workspace) then
    raise exception 'Producto inexistente';
  end if;
  insert into public.product_equivalences as e (workspace_id, texto_normalizado, product_id, contact_id,
                                                confirmaciones, ultima_vez, creado_por)
  values (p_workspace, v_norm, p_product_id, p_contact_id, 1, now(), (select auth.uid()))
  on conflict (workspace_id, texto_normalizado, product_id, coalesce(contact_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set confirmaciones = e.confirmaciones + 1, ultima_vez = now()
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.register_equivalence(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.register_equivalence(uuid, text, uuid, uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Reglas del rubro propuestas por Claude (el humano las acepta en el dashboard).
-- -----------------------------------------------------------------------------
create function public.propose_rule(p_workspace uuid, p_regla text, p_categoria text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.is_member(p_workspace, '{admin,vendedor}') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if coalesce(btrim(p_regla), '') = '' then raise exception 'Regla vacía'; end if;
  insert into public.pricing_knowledge (workspace_id, regla, categoria, estado, autor)
  values (p_workspace, btrim(p_regla), p_categoria, 'propuesta', (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.propose_rule(uuid, text, text) from public, anon;
grant execute on function public.propose_rule(uuid, text, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Aclaración al cliente pedida desde la mesa. El texto ya pasó por el guardrail
-- (checkBotOutput) en el MCP; el envío lo vuelve a validar el servidor.
-- -----------------------------------------------------------------------------
create function public.request_clarification(p_request_id uuid, p_pregunta text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.quote_requests; v_id uuid;
begin
  select * into r from public.quote_requests where id = p_request_id;
  if not found then raise exception 'Pedido no encontrado' using errcode = 'P0002'; end if;
  if not public.is_member(r.workspace_id, '{admin,vendedor}') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if coalesce(btrim(p_pregunta), '') = '' or length(p_pregunta) > 1000 then
    raise exception 'Pregunta vacía o demasiado larga';
  end if;
  insert into public.clarification_requests (workspace_id, quote_request_id, pregunta, creado_por)
  values (r.workspace_id, r.id, btrim(p_pregunta), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.request_clarification(uuid, text) from public, anon;
grant execute on function public.request_clarification(uuid, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Log de tool calls (cualquier miembro; queda atribuido a auth.uid()).
-- -----------------------------------------------------------------------------
create function public.log_tool_call(
  p_workspace uuid, p_source text, p_tool text, p_input jsonb, p_output_summary text,
  p_ok boolean, p_ms int, p_ref_id text default null
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member(p_workspace) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  insert into public.tool_call_logs (workspace_id, user_id, source, tool, input, output_summary, ok, ms, ref_id)
  values (p_workspace, (select auth.uid()), p_source, p_tool, p_input, left(p_output_summary, 2000), p_ok, p_ms, p_ref_id);
end;
$$;
revoke execute on function public.log_tool_call(uuid, text, text, jsonb, text, boolean, int, text) from public, anon;
grant execute on function public.log_tool_call(uuid, text, text, jsonb, text, boolean, int, text) to authenticated, service_role;
