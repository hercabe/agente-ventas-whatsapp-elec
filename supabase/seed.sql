-- Seed local (npx supabase db reset). v1 opera un solo negocio.
insert into public.workspaces (id, name, slug)
values ('00000000-0000-0000-0000-000000000001', 'Mi negocio', 'principal')
on conflict (id) do nothing;
-- Usuarios: npm run user:invite -- admin@local.dev admin --password 'admin1234'

-- Reglas del rubro iniciales (editables en el dashboard; la skill /cotizar las lee siempre).
insert into public.pricing_knowledge (workspace_id, regla, categoria, estado) values
  ('00000000-0000-0000-0000-000000000001', 'El cable se cotiza por rollo de 100 m salvo que el cliente pida metros sueltos.', 'cables', 'vigente'),
  ('00000000-0000-0000-0000-000000000001', 'Si piden "caño" sin más, preguntar tipo (corrugado/rígido) y diámetro antes de cotizar.', 'canalizacion', 'vigente'),
  ('00000000-0000-0000-0000-000000000001', '"Térmica" sin curva se cotiza curva C; "disyuntor" es interruptor diferencial 30 mA.', 'protecciones', 'vigente'),
  ('00000000-0000-0000-0000-000000000001', 'Colores de cable: celeste = neutro, verde-amarillo = tierra; "azul claro" equivale a celeste.', 'cables', 'vigente')
on conflict do nothing;
