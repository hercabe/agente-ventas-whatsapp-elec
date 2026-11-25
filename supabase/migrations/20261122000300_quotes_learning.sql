-- =============================================================================
-- Pedidos de cotización, presupuestos (revisiones), memoria de equivalencias,
-- reglas del rubro, aclaraciones y logs de tools.
--
-- Guardrails duros (ARQUITECTURA §1 reglas 2 y 3):
--  * authenticated NO puede escribir quotes/quote_revisions/quote_items ni sus
--    internals: Claude (MCP) solo escribe vía save_quote_draft(), que fuerza
--    estado 'listo_para_aprobar'.
--  * approve_quote() y apply_learning() solo los ejecuta service_role, desde una
--    Server Action que ya verificó el rol (requireRole).
-- =============================================================================

create type public.quote_request_estado as enum ('pendiente_cotizar', 'en_cotizacion', 'cotizado', 'descartado');
create type public.quote_estado as enum (
  'borrador', 'en_cotizacion', 'listo_para_aprobar', 'aprobado', 'enviado',
  'en_negociacion', 'aceptado', 'ganado', 'perdido', 'descartado'
);
create type public.iva_modo as enum ('mas_iva', 'iva_incluido');
create type public.confianza as enum ('alta', 'media', 'baja');
create type public.item_origen as enum ('equivalencia', 'regla', 'busqueda', 'manual');

-- -----------------------------------------------------------------------------
-- Pedidos de cotización (los crea el bot o se cargan a mano / seed)
-- renglones: [{id, texto_cliente, cantidad, unidad, notas, batch_id?, agregado_post_cotizacion?}]
-- adjuntos:  [{storage_path, mime, filename?, media_text?}]
-- -----------------------------------------------------------------------------
create table public.quote_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  conversation_id uuid, -- FK se agrega en la migración de mensajería
  renglones jsonb not null default '[]'::jsonb check (jsonb_typeof(renglones) = 'array'),
  adjuntos jsonb not null default '[]'::jsonb check (jsonb_typeof(adjuntos) = 'array'),
  texto_original text,
  estado public.quote_request_estado not null default 'pendiente_cotizar',
  indicaciones_cambio text,
  tomado_por uuid references auth.users (id) on delete set null,
  tomado_at timestamptz,
  hubspot_deal_id text,
  origen text not null default 'bot' check (origen in ('bot', 'manual', 'seed')),
  recibido_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index quote_requests_ws_estado_idx on public.quote_requests (workspace_id, estado, recibido_at);
create index quote_requests_contact_idx on public.quote_requests (contact_id, recibido_at desc);
create trigger quote_requests_updated_at before update on public.quote_requests
  for each row execute function public.set_updated_at();

alter table public.quote_requests enable row level security;
create policy quote_requests_select on public.quote_requests
  for select to authenticated using (public.is_member(workspace_id));
create policy quote_requests_insert on public.quote_requests
  for insert to authenticated with check (public.is_member(workspace_id, '{admin,vendedor}'));
create policy quote_requests_update on public.quote_requests
  for update to authenticated
  using (public.is_member(workspace_id, '{admin,vendedor}'))
  with check (public.is_member(workspace_id, '{admin,vendedor}'));

-- -----------------------------------------------------------------------------
-- Presupuestos. numero: correlativo por workspace (con ERP: número del ERP).
-- -----------------------------------------------------------------------------
create table public.quote_counters (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  last_numero int not null default 0
);
alter table public.quote_counters enable row level security;
revoke all on public.quote_counters from anon, authenticated;

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  quote_request_id uuid not null unique references public.quote_requests (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  numero int not null,
  numero_erp text,
  revision_actual int not null default 1,
  price_list_id uuid references public.price_lists (id) on delete set null,
  price_list_name text, -- snapshot visible para todos los roles (sin markup)
  iva_modo public.iva_modo not null,
  iva_pct numeric(5, 2) not null,
  estado public.quote_estado not null default 'borrador',
  neto numeric(14, 2) not null default 0,
  iva numeric(14, 2) not null default 0,
  total numeric(14, 2) not null default 0,
  validez_hasta date,
  condiciones text,
  pedido_cambios text,
  aprobado_por uuid references auth.users (id) on delete set null,
  aprobado_at timestamptz,
  aprobado_revision int,
  aprobado_snapshot jsonb, -- exactamente lo que recibe el cliente (sin costos)
  enviado_at timestamptz,
  enviado_revision int,
  wamid_envio text,
  motivo_perdida text,
  creado_por uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, numero)
);
create index quotes_ws_estado_idx on public.quotes (workspace_id, estado, updated_at desc);
create index quotes_contact_idx on public.quotes (contact_id, created_at desc);
create trigger quotes_updated_at before update on public.quotes
  for each row execute function public.set_updated_at();

create table public.quote_revisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  quote_id uuid not null references public.quotes (id) on delete cascade,
  revision int not null,
  origen text not null default 'claude' check (origen in ('claude', 'erp', 'manual')),
  -- líneas visibles para el cliente: [{orden, renglon_cliente, codigo, descripcion, unidad, cantidad,
  --   precio_unitario, subtotal, es_alternativa, sin_stock}]
  lineas jsonb not null,
  price_list_name text,
  iva_modo public.iva_modo not null,
  iva_pct numeric(5, 2) not null,
  neto numeric(14, 2) not null,
  iva numeric(14, 2) not null,
  total numeric(14, 2) not null,
  validez_hasta date,
  condiciones text,
  diff jsonb, -- vs revisión anterior: {agregadas[], quitadas[], modificadas[], total_anterior, total_nuevo}
  notas text,
  indicaciones_aplicadas text,
  creado_por uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (quote_id, revision)
);

create table public.quote_revision_internals (
  revision_id uuid primary key references public.quote_revisions (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  markup_pct numeric(7, 2),
  costo_total numeric(14, 2) not null,
  margen_pct numeric(7, 2) not null,
  lineas_bajo_costo int not null default 0,
  lineas_costos jsonb not null default '[]'::jsonb -- [{codigo, costo_unitario, costo_total}]
);

-- Líneas de la revisión actual (para aprendizaje y métricas).
create table public.quote_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  quote_id uuid not null references public.quotes (id) on delete cascade,
  orden int not null,
  renglon_id text,
  renglon_cliente text,
  texto_normalizado text,
  propuesto_product_id uuid references public.products (id) on delete set null,
  product_id uuid references public.products (id) on delete set null,
  codigo text,
  descripcion text not null,
  unidad text,
  cantidad numeric(14, 3) not null check (cantidad > 0),
  precio_unitario numeric(14, 2) not null,
  subtotal numeric(14, 2) not null,
  sin_stock boolean not null default false,
  es_alternativa boolean not null default false,
  confianza public.confianza,
  origen public.item_origen,
  dudas text
);
create index quote_items_quote_idx on public.quote_items (quote_id, orden);

create table public.quote_item_internals (
  quote_item_id uuid primary key references public.quote_items (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  costo_snapshot numeric(14, 4),
  markup_snapshot numeric(7, 2)
);

alter table public.quotes enable row level security;
alter table public.quote_revisions enable row level security;
alter table public.quote_revision_internals enable row level security;
alter table public.quote_items enable row level security;
alter table public.quote_item_internals enable row level security;

create policy quotes_select on public.quotes
  for select to authenticated using (public.is_member(workspace_id));
create policy quote_revisions_select on public.quote_revisions
  for select to authenticated using (public.is_member(workspace_id));
create policy quote_items_select on public.quote_items
  for select to authenticated using (public.is_member(workspace_id));
create policy quote_revision_internals_select on public.quote_revision_internals
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));
create policy quote_item_internals_select on public.quote_item_internals
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));

-- Nadie escribe directo: solo RPCs (save_quote_draft) o service_role.
revoke insert, update, delete on public.quotes, public.quote_revisions, public.quote_revision_internals,
  public.quote_items, public.quote_item_internals from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Memoria de equivalencias y reglas del rubro (BRIEF §6)
-- -----------------------------------------------------------------------------
create table public.product_equivalences (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  texto_normalizado text not null,
  product_id uuid not null references public.products (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete cascade,
  confirmaciones int not null default 0,
  correcciones int not null default 0,
  ultima_vez timestamptz not null default now(),
  embedding extensions.vector(1536),
  creado_por uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index product_equivalences_uniq on public.product_equivalences (
  workspace_id, texto_normalizado, product_id, coalesce(contact_id, '00000000-0000-0000-0000-000000000000'::uuid)
);
create index product_equivalences_trgm on public.product_equivalences
  using gin (texto_normalizado extensions.gin_trgm_ops);

alter table public.product_equivalences enable row level security;
create policy product_equivalences_select on public.product_equivalences
  for select to authenticated using (public.is_member(workspace_id));
create policy product_equivalences_admin_write on public.product_equivalences
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

create table public.equivalence_corrections (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  texto_normalizado text not null,
  propuesto_product_id uuid references public.products (id) on delete set null,
  correcto_product_id uuid references public.products (id) on delete set null,
  quote_id uuid references public.quotes (id) on delete set null,
  origen text not null default 'aprobacion' check (origen in ('aprobacion', 'mesa', 'erp')),
  por uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.equivalence_corrections enable row level security;
create policy equivalence_corrections_select on public.equivalence_corrections
  for select to authenticated using (public.is_member(workspace_id, '{admin,vendedor}'));
revoke insert, update, delete on public.equivalence_corrections from anon, authenticated;

create type public.regla_estado as enum ('propuesta', 'vigente', 'archivada');
create table public.pricing_knowledge (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  regla text not null,
  categoria text,
  estado public.regla_estado not null default 'propuesta',
  version int not null default 1,
  autor uuid references auth.users (id) on delete set null,
  aceptada_por uuid references auth.users (id) on delete set null,
  aceptada_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pricing_knowledge_ws_idx on public.pricing_knowledge (workspace_id, estado);
create trigger pricing_knowledge_updated_at before update on public.pricing_knowledge
  for each row execute function public.set_updated_at();
alter table public.pricing_knowledge enable row level security;
create policy pricing_knowledge_select on public.pricing_knowledge
  for select to authenticated using (public.is_member(workspace_id));
create policy pricing_knowledge_admin_write on public.pricing_knowledge
  for all to authenticated
  using (public.is_member(workspace_id, '{admin}'))
  with check (public.is_member(workspace_id, '{admin}'));

-- -----------------------------------------------------------------------------
-- Aclaraciones al cliente pedidas desde la mesa (las envía el bot, sin precios)
-- -----------------------------------------------------------------------------
create table public.clarification_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  quote_request_id uuid not null references public.quote_requests (id) on delete cascade,
  pregunta text not null,
  estado text not null default 'pending' check (estado in ('pending', 'sent', 'blocked', 'failed')),
  motivo_bloqueo text,
  creado_por uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index clarification_requests_pending_idx on public.clarification_requests (workspace_id, estado);
alter table public.clarification_requests enable row level security;
create policy clarification_requests_select on public.clarification_requests
  for select to authenticated using (public.is_member(workspace_id));
revoke insert, update, delete on public.clarification_requests from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Logs de tool calls (MCP cotizador y bot) — BRIEF §14
-- -----------------------------------------------------------------------------
create table public.tool_call_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  source text not null check (source in ('mcp', 'bot')),
  tool text not null,
  input jsonb,
  output_summary text,
  ok boolean not null default true,
  ms int,
  ref_id text,
  created_at timestamptz not null default now()
);
create index tool_call_logs_ws_idx on public.tool_call_logs (workspace_id, created_at desc);
alter table public.tool_call_logs enable row level security;
create policy tool_call_logs_select on public.tool_call_logs
  for select to authenticated using (public.is_member(workspace_id, '{admin}'));
revoke insert, update, delete on public.tool_call_logs from anon, authenticated;

revoke all on public.quote_requests, public.quotes, public.quote_revisions, public.quote_revision_internals,
  public.quote_items, public.quote_item_internals, public.product_equivalences, public.equivalence_corrections,
  public.pricing_knowledge, public.clarification_requests, public.tool_call_logs from anon;
