-- Realtime para el inbox (postgres_changes respeta la RLS de cada suscriptor).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages, public.conversations, public.notifications;
  end if;
end $$;
