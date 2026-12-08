# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Proyecto

Inbox conversacional de WhatsApp con IA operable por humano, para un negocio de materiales eléctricos. Fuente de verdad de producto: `BRIEF.md` (qué) y `ARQUITECTURA-OBJETIVO.md` (cómo). Sus "Decisiones fijas" no se re-discuten. Stack fijo: Next.js 16 + React 19 + Tailwind v4 + Supabase (auth, Postgres, RLS) + Vercel; YCloud (WhatsApp), OpenRouter (LLM del bot). El CRM es propio, en Supabase (pantalla **Clientes**; HubSpot se eliminó). Multi-tenant *preparado* (`workspace_id` + RLS en todo) pero v1 opera **un** negocio, sin alta self-service (usuarios por invitación).

Tres piezas sobre la misma base: **bot** (Route Handlers + OpenRouter), **cotización** (pantalla **Cotizador** del dashboard con IA vía OpenRouter, y en paralelo la mesa de Claude Code: MCP `mcp/cotizador` + skill `/cotizar`) y **dashboard** (aprobación, inbox, settings). Las 9 fases del plan están implementadas; lo no probado E2E es todo lo que depende de credenciales reales (YCloud, OpenRouter, Supabase remoto).

## Comandos

```bash
npm run dev                 # http://localhost:3000
npm run build
npm run lint                # incluye reglas de aislamiento (ver abajo)
npm run typecheck           # next typegen + tsc (genera PageProps/LayoutProps de rutas nuevas)
npm test                    # Vitest: unit + tests de base (PGlite)
npm run db:test             # solo tests de base (tests/db)
npx vitest run src/lib/pricing.test.ts          # un archivo
npx vitest run -t "markup 30"                   # por nombre de test

npm run cotizador:typecheck # typecheck del MCP (workspace npm aparte)
npm run cotizador:login     # login del MCP con el usuario del dashboard

npm run user:invite -- email@x.com vendedor [--password X]   # alta de usuarios + membresía
npm run user:mfa-reset -- email@x.com                        # borra la verificación en 2 pasos (perdió el celular)
npm run catalog:import -- archivo.csv                        # catálogo (stock + costos)
npm run seed:pedidos -- [archivo.json]                       # pedidos de prueba para /cotizar
npm run ycloud:connect -- --api-key K --phone +549… [--coexistence]   # API key cifrada + número + webhook firmado
npm run jobs:dev            # worker local: llama a /api/jobs/tick cada 2 s

# Supabase CLI (requiere Docker para el stack local)
npx supabase start | db reset | migration new <n> | link --project-ref <ref> | db push
```

Los scripts de `scripts/` corren con `tsx --env-file=.env.local` y usan la secret key.

## Tests de base de datos sin Docker

`tests/db/harness.ts` levanta Postgres en memoria (PGlite) con `tests/db/supabase-shim.sql` (roles `anon`/`authenticated`/`service_role`, `auth.users`, `auth.uid()`) y aplica **todas** las migraciones reales en orden. `asUser(db, userId, fn)` corre como `authenticated` con ese JWT y hace rollback; `commitAsUser`/`commitAsService` confirman (para encadenar pasos). Toda migración nueva debe pasar acá; las partes que usan extensiones que PGlite no tiene (pg_cron, pg_net, vault) deben autoprotegerse con chequeos a `pg_available_extensions`. Para RLS/RPCs nuevas, agregar tests en `tests/db/`.

## Next.js 16: diferencias que importan acá

Leer `node_modules/next/dist/docs/` antes de usar APIs de Next (ver AGENTS.md).

- **`middleware.ts` ahora es `proxy.ts`** (`src/proxy.ts`). Rutas públicas (webhooks, `/api/jobs/tick`) se agregan a `PUBLIC_PATHS` en `src/lib/supabase/proxy.ts`.
- **`cacheComponents: true`**: leer `cookies()`, `headers()`, `searchParams`/`params` o `useSearchParams()` fuera de `<Suspense>` es error de build. Patrón usado en todas las páginas: `page.tsx` estático que renderiza un componente async dentro de `<Suspense>` y le pasa la promesa de `searchParams`/`params`. No hacer `await` de la sesión en el nivel superior de un layout.
- En Route Handlers solo `export const maxDuration` (no `dynamic`/`revalidate`).
- Tras mutar en una Server Action, llamar `refresh()` de `next/cache`.
- Server Actions aceptan hasta 4 MB (`experimental.serverActions.bodySizeLimit`); Vercel corta en 4,5 MB.
- Tailwind v4 vía loader de Turbopack; tema con `@theme` en `src/app/globals.css`.

## Supabase: clientes, roles y RLS

Cuatro clientes en `src/lib/supabase/`:
- `client.ts` (browser), `server.ts` (Server Components/Actions/Route Handlers, JWT del usuario), `proxy.ts` (`updateSession` en `src/proxy.ts`).
- `admin.ts` → **secret key, saltea RLS**. Solo para webhooks/jobs o tras `requireRole()` en una Server Action. Nunca en código cliente.

`src/lib/auth.ts` es la Data Access Layer: `getCurrentUser()`, `getMembership()` (workspace + rol vía RPC `get_my_membership`), `requireRole(roles)` para Server Actions. Roles: `admin | vendedor | viewer` (matriz en el plan / BRIEF §17).

**MFA obligatorio para admin (TOTP):** `is_member` solo reconoce una membresía `admin` si el JWT tiene `aal = 'aal2'` (migración `20261208000300_admin_mfa.sql`); con aal1 el admin no ve nada vía RLS/RPC. `get_my_membership` no lo exige (la app lo usa para redirigir). En la app, `getMembership()` manda al admin sin aal2 a `/auth/mfa` (activar con QR / ingresar código / agregar dispositivo) y `requireRole()` lo rechaza con `ForbiddenError`; regla pura en `src/lib/mfa.ts`. El MCP pide el código en `cotizador:login` y `resolveMembership` falla con un mensaje claro si un admin no tiene aal2. En tests de base, `asUser` usa aal2 por defecto y `asUserAal1` simula sesión sin segundo factor.

RLS: toda tabla usa `public.is_member(workspace_id, roles[])`. Patrón: select = miembro; operación = `{admin,vendedor}`; configuración = `{admin}`. **Costos/markups/márgenes viven en tablas hermanas** (`product_costs`, `price_lists`, `quote_revision_internals`, `quote_item_internals`) con select `{admin,vendedor}`: el viewer y el bot nunca los ven. En funciones nuevas: `security definer` + `set search_path = ''` + `revoke execute ... from public, anon` + grant explícito (Postgres concede EXECUTE a PUBLIC por defecto).

**Grants de tablas explícitos (obligatorio):** los proyectos nuevos de Supabase NO otorgan SELECT/INSERT/UPDATE/DELETE por defecto a `authenticated`/`service_role` sobre tablas creadas en migraciones (solo TRUNCATE/REFERENCES/TRIGGER). Toda tabla nueva necesita en su migración `grant ... to service_role` y los grants que correspondan a `authenticated`, sin `anon`. El shim de PGlite reproduce estos defaults: si falta un grant, los tests de `tests/db` fallan. Referencia: `20261124000100_explicit_table_grants.sql`. Para aplicar migraciones al proyecto: `npx supabase db push --remote` (sin `--remote`, el CLI v3 apunta a la base local).

## Reglas duras del dominio (no romper)

1. **Precios solo desde `src/lib/pricing.ts`** (`calcularPresupuesto`, centavos enteros, markup sobre costo). Ni el LLM ni SQL calculan precios.
2. **Ninguna IA aprueba ni envía precios.** `authenticated` no puede escribir `quotes*`; la mesa solo escribe vía RPC `save_quote_draft` (fuerza `listo_para_aprobar`). `approve_quote`/`apply_learning`/`request_quote_changes`/`discard_quote` son solo `service_role`, llamadas desde Server Actions tras `requireRole` (`src/lib/quotes/approve.ts`). Lo aprobado es `aprobado_snapshot`, generado por `src/lib/quotes/render.ts` — la misma función que la vista previa (lo que se ve es lo que se envía). El snapshot nunca incluye costo/markup/margen/lista.
3. **El MCP cotizador no tiene SQL libre ni secret key**: usa la publishable key + JWT del usuario (sesión en `~/.config/agente-ventas/cotizador-session.json`), así RLS aplica y todo queda atribuido.
4. **Guardrail de salida** (`src/lib/agent/guardrails.ts`, `checkBotOutput`): todo texto de IA hacia el cliente pasa por ahí (bloquea moneda, montos, %, costos, listas, "hay stock"; deja pasar medidas como "2x20", "40A 30mA").
5. **El conector de stock/costo es intercambiable** (`src/lib/stock/types.ts` `StockCostProvider`; v1 `SupabaseStockProvider`, futuro ERP).

Módulos **compartidos con el MCP** (`pricing.ts`, `text/normalize.ts`, `stock/*`, `agent/guardrails.ts`) deben ser puros: imports relativos, sin `@/`, sin `server-only`, sin Next. ESLint lo exige, y también prohíbe que `src/lib/agent/**` importe pricing/stock/approve. `normalizeSearchText` (TS) y `public.normalize_search_text` (SQL) deben coincidir (hay test de paridad).

## Flujos principales

**Cotización** — Pedido (`quote_requests`, lo crea el bot o `seed:pedidos`) → `/cotizar` en Claude Code (`.claude/skills/cotizar/`, tools `mcp__cotizador__*`: equivalencias → reglas (`pricing_knowledge`) → `search_products` → stock/costo → `calcular_precios` → `guardar_borrador`) → `/pedidos` y `/presupuestos/[id]` → **Aprobar** (snapshot + aprendizaje en `product_equivalences`/`equivalence_corrections` + job `quote.send`, clave `quote:{id}:rev:{n}`) o **Pedir cambios** (vuelve a `pendiente_cotizar` con indicaciones; la próxima `/cotizar` crea una revisión con diff). Etapas comerciales posteriores las mueve el humano (`moverEtapaAction`).

**Cotizador web** — `/cotizador` (ex `/pedidos`, redirect en `next.config.ts`) lista pedidos del más antiguo al más nuevo con botón **Cotizar** → `/cotizador/[requestId]` (`maxDuration = 120`). Sin sesión abierta, `generarAction` toma el pedido y `generarPropuesta` (`src/lib/cotizador/engine.ts`) corre 2 llamadas JSON estrictas: interpretar renglones (jerga → descripción técnica + búsquedas) y, sobre candidatos de `CatalogoCotizador` (`context.ts`: equivalencias aprendidas + revisión anterior + `product_alternatives` confirmadas + `search_products`), dejar **todos** los equivalentes técnicos de cualquier marca (la IA no recibe costos). Orden/recomendación determinística en `model/rank.ts`: cotizable → stock → aprendido → más barata (menor costo), decisión del usuario. Estado en `cotizador_sessions` (jsonb `propuesta` + `chat`, solo admin/vendedor, una abierta por pedido). Tabla y chat aplican las mismas operaciones puras (`model/ops.ts`); el chat es un loop con tools `buscar_productos` + `aplicar_cambios` (y puede `propose_rule`). Guardar (`save.ts`) = `priceDraft` (compartido con el MCP en `src/lib/quotes/price-draft.ts`) + `save_quote_draft` con JWT del usuario + `register_alternatives` (opciones que quedaron = equivalentes confirmados; ✕ = descartado). **Precio manual** por renglón (`Renglon.precio_manual`, guardado NETO; op `precio`, solo humano, el chat no la expone) → `precioUnitarioManual` de `calcularPresupuesto` vía `precioManualADisplay`. **Kits/combos** (`product_kits` + `product_kit_items`, disparador por palabras clave normalizadas y/o producto): `anexarKits` (`context.ts`) calcula `Renglon.kits` con `model/kits.ts`; tildar una sugerencia o “+ agregar adicional” crea un renglón con `adicional_de` (sin `renglon_cliente` → no genera equivalencias); al guardar, `learn_kit_item` suma usos o crea el kit “aprendido” del producto base. CRUD en `/aprendizaje` (Aprendizaje técnico: equivalencias agrupadas por texto con varios productos, reglas del rubro, kits; `save_kit` atómico, solo admin). Modelo: `agent_settings.models.cotizador` (default `anthropic/claude-sonnet-5.5`); **no mandar `temperature` a Claude** (OpenRouter devuelve "No endpoints found" con `require_parameters`). Costo en `agent_runs` (`kind = 'cotizador'`). Marca: columna `marca` del catálogo o, si falta, prefijo de código (`pricing_settings.marca_prefijos`, trigger `products_fill_brand`, editable en Catálogo).

**Mensajería (YCloud)** — `POST /api/webhooks/ycloud/[endpointKey]`: firma HMAC (`src/lib/ycloud/signature.ts`, body crudo) → `normalizeYCloudEvent` → RPCs atómicas `ingest_whatsapp_inbound` / `ingest_whatsapp_echo` / `apply_message_status` (dedupe por event.id y wamid) → `afterInbound` (`src/lib/whatsapp/inbound.ts`: media.download, presupuestos pendientes, hooks). El webhook solo persiste y encola: debe responder < 6 s. **Varios números:** uno por fila de `whatsapp_channels` (`ycloud:connect` una vez por número, `--alias`); todos en la misma cuenta de YCloud (una sola API key por workspace, el script aborta si la key no ve los números ya conectados). Cada conversación queda atada a su canal y las respuestas/presupuestos salen por ese número. `alias` (editable en Integraciones) identifica el número en el inbox (`channelLabel`). Plantillas: se crean y sincronizan en todas las WABA de los canales activos; `templates.status` es el estado combinado (APPROVED solo si lo está en todas, `src/lib/whatsapp/template-status.ts`) y `status_by_waba` guarda el detalle.

**Salida a WhatsApp: único camino** `sendMessage` (`src/lib/whatsapp/send.ts`) → política pura `decideSend` (`policy.ts`: ventana 24 h con margen de 5 min calculada por nosotros desde `conversations.window_expires_at`, guardrail para bot/aclaraciones, snapshot obligatorio para presupuestos, override solo admin+motivo auditado) → RPC `create_outbound` (outbox idempotente + mensaje visible + job `whatsapp.send`) → `deliver.ts` re-chequea la política y llama `sendDirectly` con `externalId = outbound.id`. YCloud no tiene idempotency key: ante timeout/5xx el outbox queda `unknown` y se espera el webhook antes de reintentar. `WHATSAPP_SEND_MODE=dry_run` no llama a YCloud.

**Bot** — cada inbound hace `bump_buffer` (hook en `src/lib/agent/register.ts`; debounce por `version`, espera mayor con media y tope `buffer_max_wait_ms`). El tick toma buffers vencidos (`claim_due_buffers`, espera que la media esté `processed`) → `runAgentForBatch` (`src/lib/agent/engine.ts`): análisis JSON estricto (`analysis.ts`) → datos del cliente → registro del pedido (`requests.ts`, idempotente por lote) → compuerta `botMayReply` (`state.ts`) → derivación determinística (`handoff.ts`) → respuesta con tools activables (`tools/`, registro en `tools/registry.ts`, toggles en `agent_tools`; `transferir_a_humano` es core) → guardrail (regenera 1 vez, luego texto seguro) → `sendMessage`. Calificación: nombre → botones de tipo (los envía el motor, ids `tipo:*`, parse sin LLM en `qualification.ts`) → empresa. Prompt: guardrails fijos en código + prompts publicados (`prompts`/`prompt_versions`, publicar vía RPC `publish_prompt_version`) + `business_info`. Media → texto en `src/lib/media/process.ts` (transcripción OpenRouter con fallback multimodal, OCR por visión, PDF con file-parser, xlsx/csv local).

**Background** — tabla `jobs` + RPCs (`enqueue_job`, `claim_jobs` SKIP LOCKED + lease, `complete_job`, `fail_job` con backoff, `snooze_job`), solo `service_role`. Handlers en `src/lib/jobs/handlers/index.ts` (`registerHandler` para agregar). Disparo: pg_cron cada 5 s → `kick_tick()` → pg_net `POST /api/jobs/tick` (header `x-tick-secret`; URL y secreto en Vault) solo si `has_due_work()`. En local: `npm run jobs:dev`.

**Clientes (CRM)** — `/clientes` y `/clientes/[id]`. Una fila por cliente desde la vista `client_overview` (`security_invoker`, RLS de las tablas base): `estado_auto` sale del pedido/presupuesto activo más reciente + `conversations.last_inbound_at` (+ `sin_actividad` tras `client_settings.dias_inactividad`, default 15); `estado` efectivo = `contacts.estado_manual` solo si `estado_manual_at >= ultimo_evento_at`. Los estados viven en `src/lib/clients/estados.ts` (test de paridad con el check SQL) y las etiquetas en `CLIENT_ESTADO` (`components/ui.tsx`). `saveSeguimientoAction` mueve la etapa del presupuesto (vía `src/lib/quotes/move-stage.ts`, transiciones en `stages.ts`) cuando el estado elegido es una etapa comercial válida; si no, guarda override auditado. `search_text` usa `normalize_search_text` (buscar con `normalizeSearchText`).

**Templates** — `src/lib/whatsapp/templates.ts` (validación estricta, idioma `es`, base: `presupuesto_listo`, `retomar_conversacion`, `aclaracion_pedido`). Con ventana cerrada, `quote.send` envía `presupuesto_listo` y marca `quotes.envio_pendiente`; el próximo inbound del cliente dispara el envío del detalle.

**UI** — inbox en `src/app/(dashboard)/inbox/` (lista + hilo; `RealtimeRefresh` se suscribe a `postgres_changes` y hace `router.refresh()`, los datos siempre se leen en Server Components). Configuración en `/settings/*` (solo admin). En componentes, `Date.now()` en render rompe el lint de pureza de React: usar helpers de `src/lib/format.ts`.

## Variables de entorno

Plantilla en `.env.example`. Servidor: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `APP_ENCRYPTION_KEY` (AES-256-GCM de tokens de integraciones, `src/lib/crypto/secrets.ts`), `JOBS_TICK_SECRET`, `APP_BASE_URL`, `WHATSAPP_SEND_MODE` (`dry_run` | `live`). Validadas en `src/lib/env.ts`. Cargar las mismas en Vercel.

## Supabase (config)

- `enable_signup = false`. Templates de email → `/auth/confirm?token_hash={{ .TokenHash }}&type=<email|invite>&next=...` (invitación: `next=/auth/set-password`). Para login por código en el MCP, el template de magic link debe incluir `{{ .Token }}`.
- `.mcp.json`: `cotizador` (stdio, local), `supabase` (hosted, solo desarrollo; no se usa en la operación) y `context7` (docs; regla en `.claude/rules/context7.md`).
