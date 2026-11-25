-- =============================================================================
-- Clientes: Supabase pasa a ser el repositorio de clientes y su seguimiento
-- comercial. Se elimina la integración con HubSpot.
--
--  * contacts: override manual del estado + próximo seguimiento.
--  * client_settings: días sin actividad para marcar "sin_actividad".
--  * client_overview (vista, security_invoker → aplica RLS de las tablas base):
--    estado automático calculado desde pedidos, presupuestos y mensajes, y el
--    estado efectivo (el manual vale hasta que ocurre un evento más nuevo).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Fuera HubSpot
-- -----------------------------------------------------------------------------
drop table if exists public.hubspot_mappings;
alter table public.contacts drop column if exists hubspot_contact_id, drop column if exists hubspot_company_id;
alter table public.quote_requests drop column if exists hubspot_deal_id;
delete from public.integrations where provider = 'hubspot';
-- Jobs encolados que ya no tienen handler.
update public.jobs set status = 'cancelled', last_error = 'HubSpot eliminado', locked_until = null
  where type like 'hubspot.%' and status in ('pending', 'running');
-- El valor 'hubspot' del enum integration_provider queda sin uso (Postgres no permite quitarlo).

-- -----------------------------------------------------------------------------
-- 2. Seguimiento en contacts
-- -----------------------------------------------------------------------------
alter table public.contacts
  add column estado_manual text check (estado_manual in (
    'calificando', 'sin_pedido', 'pendiente_cotizar', 'cotizando', 'para_aprobar', 'esperando_respuesta',
    'cliente_respondio', 'en_negociacion', 'aceptado', 'ganado', 'perdido', 'sin_actividad'
  )),
  add column estado_manual_at timestamptz,
  add column estado_manual_por uuid references auth.users (id) on delete set null,
  add column proximo_seguimiento date,
  add column seguimiento_nota text;

create index contacts_ws_seguimiento_idx on public.contacts (workspace_id, proximo_seguimiento)
  where proximo_seguimiento is not null;

-- -----------------------------------------------------------------------------
-- 3. Configuración
-- -----------------------------------------------------------------------------
create table public.client_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  dias_inactividad int not null default 15 check (dias_inactividad between 1 and 365),
  updated_at timestamptz not null default now()
);
create trigger client_settings_updated_at before update on public.client_settings
  for each row execute function public.set_updated_at();
alter table public.client_settings enable row level security;
create policy client_settings_select on public.client_settings
  for select to authenticated using (public.is_member(workspace_id));
create policy client_settings_admin_write on public.client_settings
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));
grant all on public.client_settings to service_role;
grant select, insert, update, delete on public.client_settings to authenticated;
revoke all on public.client_settings from anon;

-- -----------------------------------------------------------------------------
-- 4. Vista de seguimiento (una fila por cliente)
--
-- "Pedido activo" = el quote_request más reciente que no está descartado (ni su
-- presupuesto). Prioridad del estado automático:
--   presupuesto ganado/perdido/aceptado/en_negociacion → ese estado
--   presupuesto enviado/aprobado → cliente_respondio si escribió después del
--     envío, si no esperando_respuesta
--   listo_para_aprobar → para_aprobar · borrador/en_cotizacion → cotizando
--   pedido pendiente_cotizar → pendiente_cotizar
--   sin pedido → calificando (onboarding incompleto) o sin_pedido
-- Si el estado espera al cliente y no hubo actividad en N días → sin_actividad.
-- -----------------------------------------------------------------------------
create view public.client_overview with (security_invoker = true) as
with conv as (
  select
    contact_id,
    max(last_inbound_at) as last_inbound_at,
    max(last_message_at) as last_message_at,
    (array_agg(id order by last_message_at desc nulls last))[1] as conversation_id
  from public.conversations
  group by contact_id
),
req as (
  select distinct on (r.contact_id)
    r.contact_id,
    r.id as request_id,
    r.estado::text as request_estado,
    r.recibido_at,
    r.updated_at as request_updated_at,
    q.id as quote_id,
    q.numero as quote_numero,
    q.estado::text as quote_estado,
    q.total as quote_total,
    q.enviado_at,
    q.updated_at as quote_updated_at
  from public.quote_requests r
  left join public.quotes q on q.quote_request_id = r.id
  where r.estado <> 'descartado' and (q.id is null or q.estado <> 'descartado')
  order by r.contact_id, r.recibido_at desc
),
base as (
  select
    c.id, c.workspace_id, c.phone_e164, c.nombre, c.profile_name, c.razon_social, c.cuit,
    c.tipo_cliente, c.tags, c.onboarding_step, c.created_at,
    c.estado_manual, c.estado_manual_at, c.proximo_seguimiento, c.seguimiento_nota,
    conv.conversation_id, conv.last_inbound_at, conv.last_message_at,
    req.request_id, req.request_estado, req.recibido_at,
    req.quote_id, req.quote_numero, req.quote_estado, req.quote_total, req.enviado_at,
    coalesce(s.dias_inactividad, 15) as dias_inactividad,
    greatest(c.created_at, conv.last_message_at, req.recibido_at, req.request_updated_at, req.quote_updated_at) as ultima_actividad_at,
    greatest(conv.last_inbound_at, req.recibido_at, req.request_updated_at, req.quote_updated_at) as ultimo_evento_at,
    case
      when req.quote_estado in ('ganado', 'perdido', 'aceptado', 'en_negociacion') then req.quote_estado
      when req.quote_estado in ('enviado', 'aprobado') then
        case when conv.last_inbound_at > coalesce(req.enviado_at, req.quote_updated_at) then 'cliente_respondio'
             else 'esperando_respuesta' end
      when req.quote_estado = 'listo_para_aprobar' then 'para_aprobar'
      when req.quote_estado in ('borrador', 'en_cotizacion') or req.request_estado = 'en_cotizacion' then 'cotizando'
      when req.request_id is not null then 'pendiente_cotizar'
      when c.onboarding_step <> 'complete' then 'calificando'
      else 'sin_pedido'
    end as estado_calc
  from public.contacts c
  left join conv on conv.contact_id = c.id
  left join req on req.contact_id = c.id
  left join public.client_settings s on s.workspace_id = c.workspace_id
),
auto as (
  select b.*,
    case
      when b.estado_calc in ('calificando', 'sin_pedido', 'esperando_respuesta', 'en_negociacion', 'aceptado')
        and b.ultima_actividad_at < now() - make_interval(days => b.dias_inactividad)
      then 'sin_actividad'
      else b.estado_calc
    end as estado_auto
  from base b
)
select
  a.id, a.workspace_id, a.phone_e164, a.nombre, a.profile_name, a.razon_social, a.cuit, a.tipo_cliente, a.tags,
  a.onboarding_step, a.created_at, a.conversation_id, a.last_inbound_at, a.last_message_at,
  a.request_id, a.request_estado, a.recibido_at, a.quote_id, a.quote_numero, a.quote_estado, a.quote_total, a.enviado_at,
  a.ultima_actividad_at, a.estado_auto, a.estado_manual, a.estado_manual_at,
  (a.estado_manual is not null and (a.ultimo_evento_at is null or a.estado_manual_at >= a.ultimo_evento_at)) as estado_es_manual,
  case
    when a.estado_manual is not null and (a.ultimo_evento_at is null or a.estado_manual_at >= a.ultimo_evento_at)
    then a.estado_manual
    else a.estado_auto
  end as estado,
  a.proximo_seguimiento, a.seguimiento_nota,
  public.normalize_search_text(
    coalesce(a.nombre, '') || ' ' || coalesce(a.razon_social, '') || ' ' || coalesce(a.profile_name, '') || ' ' ||
    a.phone_e164 || ' ' || coalesce(a.cuit, '') || ' ' || coalesce(regexp_replace(a.cuit, '[^0-9]', '', 'g'), '')
  ) as search_text
from auto a;

revoke all on public.client_overview from public, anon;
grant select on public.client_overview to authenticated, service_role;
