# Agente de ventas por WhatsApp

Es un inbox de WhatsApp con IA que el equipo puede operar, pensado para un negocio de materiales eléctricos. Producto: [BRIEF.md](BRIEF.md) · Arquitectura: [ARQUITECTURA-OBJETIVO.md](ARQUITECTURA-OBJETIVO.md) · Guía técnica: [CLAUDE.md](CLAUDE.md).

**Stack:** Next.js 16 · Tailwind v4 · Supabase (auth, Postgres, RLS, Storage, Realtime, pg_cron) · Vercel · YCloud · OpenRouter. CRM propio (pantalla Clientes).

## Puesta en marcha

### 1. Supabase
1. Crear el proyecto. En **Database → Extensions**, habilitar `pg_cron`, `pg_net`, `vector`, `pg_trgm` y `unaccent`.
2. Completar `.env.local` (plantilla en `.env.example`) con la URL, la publishable key y la secret key.
3. Aplicar las migraciones:
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push --remote   # el CLI v3 apunta a la base local si no se pasa --remote
   ```
4. Cargar en **Vault** (SQL editor) la URL y el secreto del worker:
   ```sql
   select vault.create_secret('https://<tu-app>.vercel.app/api/jobs/tick', 'jobs_tick_url');
   select vault.create_secret('<JOBS_TICK_SECRET>', 'jobs_tick_secret');
   ```
5. En **Auth**:
   - Desactivar el signup.
   - En **URL Configuration**, agregar `http://localhost:3000/**` y el dominio de Vercel.
   - Templates de email: Supabase solo deja editarlos con **SMTP propio** (Authentication → Emails → SMTP Settings, p. ej. Resend o Brevo). Hasta configurarlo, los usuarios se crean con contraseña (`npm run user:invite -- email rol --password X`) y no hace falta tocar templates. Con SMTP: links a `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<invite|email|recovery>&next=…` (invitación y reset: `next=/auth/set-password`; magic link con `{{ .Token }}` para el login por código del cotizador).
6. Crear el workspace y el primer admin:
   ```sql
   insert into workspaces (name, slug) values ('Mi negocio', 'principal');
   ```
   ```bash
   npm run user:invite -- admin@negocio.com admin --password '...'
   ```

### 2. Datos para probar sin WhatsApp
```bash
npm run catalog:import -- supabase/seed-data/catalogo-ejemplo.csv   # o la exportación real del ERP
npm run seed:pedidos                                                 # o un JSON con 10–20 pedidos reales
```

### 3. Mesa de cotización (cada vendedor, en Claude Code)
```bash
npm install
npm run cotizador:login     # mismo usuario del dashboard (la contraseña se ve como ****)
```
En Claude Code:
1. Aprobar el MCP `cotizador` y reconectar con `/mcp`.
2. Ejecutar `/cotizar`.
3. Aprobar el presupuesto en el dashboard, en **Pedidos → Presupuesto**.

### 4. Integraciones
- **OpenRouter:** en **Configuración → Integraciones**, pegar la API key. La app la valida y la guarda cifrada.
- **YCloud:**
  ```bash
  npm run ycloud:connect -- --api-key <KEY> --phone +549… [--coexistence]
  ```
  Requiere `APP_BASE_URL` con una URL pública. El script registra el webhook firmado.
- **Templates:** en **Configuración → Templates**, usar **Crear templates base** y esperar a que Meta los apruebe.
- Cuando todo esté listo, poner `WHATSAPP_SEND_MODE=live`.

### 5. Vercel
1. Importar el repo.
2. Cargar las variables de `.env.example`: Supabase, `APP_ENCRYPTION_KEY`, `JOBS_TICK_SECRET`, `APP_BASE_URL` y `WHATSAPP_SEND_MODE`.
3. Para uso comercial hace falta el plan Pro.

## Desarrollo
```bash
npm run dev          # app
npm run jobs:dev     # worker local (reemplaza a pg_cron)
npm test             # 182 tests: unit + migraciones/RLS reales sobre PGlite (no requiere Docker)
npm run lint && npm run typecheck && npm run cotizador:typecheck
```
