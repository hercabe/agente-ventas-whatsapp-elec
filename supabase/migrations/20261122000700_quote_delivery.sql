-- Envío de presupuestos: si la ventana está cerrada se envía el template
-- "presupuesto_listo" y el detalle queda pendiente hasta que el cliente responda.
alter table public.quotes add column envio_pendiente boolean not null default false;
alter table public.quotes add column envio_template_at timestamptz;
create index quotes_envio_pendiente_idx on public.quotes (contact_id) where envio_pendiente;

-- La aclaración pedida desde la mesa se encola para que el bot la envíe.
create or replace function public.request_clarification(p_request_id uuid, p_pregunta text)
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
  perform public.enqueue_job(r.workspace_id, 'clarification.send', jsonb_build_object('clarificationId', v_id), 'clarification:' || v_id::text, now(), 5);
  return v_id;
end;
$$;
