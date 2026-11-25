-- GRANTs explícitos sobre las tablas de public.
--
-- Las migraciones anteriores asumían los privilegios por defecto clásicos de
-- Supabase (`alter default privileges ... grant all on tables to anon,
-- authenticated, service_role`) y solo hacían REVOKE de lo que no querían.
-- Los proyectos nuevos de Supabase pueden crearse sin esos grants por defecto
-- (tablas no expuestas automáticamente a la Data API): ahí `authenticated` no
-- tenía ningún privilegio y todo fallaba con "permission denied for table".
--
-- Esta migración deja el estado buscado sin depender de los defaults:
--   1. service_role: todo (saltea RLS; webhooks/jobs/scripts).
--   2. authenticated: todo, y después se re-aplican los mismos REVOKE que las
--      migraciones anteriores (RLS sigue siendo la segunda barrera).
--   3. anon: nada sobre tablas (ninguna política lo habilita de todos modos).
-- Es idempotente: en un entorno con defaults clásicos el resultado es el mismo.

grant usage on schema public to authenticated, service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- Re-aplicar las restricciones de las migraciones anteriores para authenticated.

-- core_workspaces
revoke insert, update, delete on public.audit_log from authenticated;
revoke insert, update, delete on public.events from authenticated;

-- quotes_learning
revoke all on public.quote_counters from authenticated;
revoke insert, update, delete on public.quotes, public.quote_revisions, public.quote_revision_internals,
  public.quote_items, public.quote_item_internals from authenticated;
revoke insert, update, delete on public.equivalence_corrections from authenticated;
revoke insert, update, delete on public.clarification_requests from authenticated;
revoke insert, update, delete on public.tool_call_logs from authenticated;

-- jobs
revoke insert, update, delete on public.jobs from authenticated;

-- messaging (integrations y whatsapp_channels: solo columnas no sensibles)
revoke all on public.integrations from authenticated;
grant select (workspace_id, provider, meta, status, last_error, updated_at) on public.integrations to authenticated;
revoke all on public.whatsapp_channels from authenticated;
grant select (id, workspace_id, phone_e164, display_name, coexistence, active, created_at) on public.whatsapp_channels to authenticated;
revoke insert, update, delete on public.conversations from authenticated;
revoke insert, update, delete on public.messages from authenticated;
revoke insert, update, delete on public.webhook_events from authenticated;
revoke insert, update, delete on public.outbound_messages from authenticated;
revoke insert, update, delete on public.templates from authenticated;

-- agent
revoke all on public.conversation_buffers from authenticated;
revoke insert, update, delete on public.message_batches from authenticated;
revoke insert, update, delete on public.agent_runs from authenticated;
revoke insert, delete on public.notifications from authenticated;

-- jobs_cron
revoke all on public.tick_lease from authenticated;
