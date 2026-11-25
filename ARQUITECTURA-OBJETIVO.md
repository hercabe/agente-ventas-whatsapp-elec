---
proyecto: Agente de ventas por WhatsApp — Materiales eléctricos
doc: arquitectura objetivo + arranque
actualizado: 2026-11-22
relacionado: BRIEF.md
---

# Arquitectura objetivo: cómo queda hecho y cómo arrancar

> Complementa `BRIEF.md`. El brief dice *qué* (producto + módulos); esto dice *cómo se ve terminado*,
> *qué modelo de datos* y *qué se hace el día 1*.
> Base técnica: este repo (Next.js 16 + Supabase SSR + Vercel) ya tiene auth, proxy y layout del dashboard.
> Ver `CLAUDE.md` para las convenciones de Next 16 (`proxy.ts`, `cacheComponents`, clientes de Supabase).

---

## 1. Cómo se ve cuando está hecho

Tres piezas sobre una misma base Supabase (esquema con `workspace_id`, **v1 un solo negocio**):

| Pieza | Dónde corre | IA | Qué hace |
|-------|-------------|----|----------|
| **Bot de WhatsApp** | Next.js en Vercel (Route Handlers) | OpenRouter | Alta del cliente, recepción del pedido, respuestas generales, envío del presupuesto aprobado |
| **Mesa de cotización** | **Claude Code** en la máquina de cada usuario del dashboard (con su propio login) | Claude | Matching pedido → productos, stock, costo, propuesta, aprendizaje |
| **Dashboard** | Next.js en Vercel | — | Inbox, aprobación, etapas, configuración, equivalencias |

### Runtime (del pedido al presupuesto enviado)

```
WhatsApp (YCloud)
        │  webhook inbound
        ▼
[1] Ingress + Normalizador        → evento unificado {workspace, from, type, text|media, ts, wamid}
        ▼
[2] Buffer / debounce              → agrupa por SILENCIO del cliente (texto + audio transcrito + OCR + PDF)
        ▼
[3] Bot (OpenRouter)               → ¿cliente nuevo? → pide NOMBRE + TIPO (botones: consumidor final · empresa · electricista)
        │                            ¿pedido de presupuesto? → extrae renglones crudos {texto_cliente, cantidad, unidad}
        ▼
[4] Pedido registrado              → quote_requests (pendiente_cotizar) · Clientes: "Pendiente de cotizar" · aviso al equipo
        │                            bot al cliente: "recibimos tu pedido, te enviamos el presupuesto en breve"
        ▼
══════════════════════ MESA DE COTIZACIÓN (Claude Code + MCP "cotizador") ══════════════════════
[5] /cotizar <pedido>              → leer pedido + adjuntos + tipo de cliente + historial
        ▼
[6] Matching                       → 1º equivalencias aprendidas · 2º reglas del rubro · 3º búsqueda en catálogo
        ▼                            (full-text + atributos + pgvector)
[7] Stock + costo                  → tools del conector (v1: Supabase · futuro: ERP)
        ▼
[8] Propuesta de ítems             → tabla con confianza, origen, alternativas y dudas
        ▼
[9] Conversación con el humano     → correcciones · (opc.) pregunta de aclaración al cliente vía bot
        ▼
[10] Humano elige LISTA + IVA      → calcular_precios() (código determinístico, no el LLM)
        ▼
[11] Guardar borrador              → quotes (listo_para_aprobar) + quote_items + registro de aprendizaje
═════════════════════════════════════════════════════════════════════════════════════════════════
        ▼
[12] ⚠️ APROBACIÓN HUMANA          → dashboard: vista previa exacta → Aprobar (congela aprobado_snapshot)
        │   ↺ ¿cambios?               → editar en el ERP (mismo número) → "Refrescar desde ERP" → nueva revisión + diff
        │                              (v1 sin ERP: "Volver a la mesa" con indicaciones → /cotizar → nueva revisión)
        ▼
[13] Envío por el BOT (YCloud)     → snapshot aprobado tal cual: mensaje (+ PDF) | template si ventana cerrada
        ▼
[14] Post-aprobación               → equivalencias confirmadas/corregidas · Clientes: "Cotizado – esperando respuesta"
        ▼
[15] Seguimiento                   → el humano mueve etapas (Negociación · Aprobación y Cierre · Ganada · Perdida)
```

**Reglas de diseño que no se negocian:**
1. **El precio lo calcula código determinístico** (`calcular_precios`), nunca el LLM, con la lista y el IVA que eligió el humano.
2. **Ninguna IA puede enviar un precio al cliente.** Ni el bot ni Claude Code tienen esa tool. El único camino es
   **Aprobar** en el dashboard (Server Action con chequeo de rol), que congela `aprobado_snapshot` y dispara el envío.
3. **Claude Code no tiene SQL libre** sobre la base: usa un **MCP propio ("cotizador")** con tools acotadas.
   (El MCP de Supabase de `.mcp.json` queda para desarrollo; no se usa en la operación diaria.)
4. **El conector de stock/costo es intercambiable**: las tools no saben si atrás hay Supabase o el ERP.

### La pieza clave: la mesa de cotización

**Componentes en el repo:**
- `mcp/cotizador/`: **servidor MCP** (TypeScript, stdio) que Claude Code levanta localmente. **Cada persona se autentica con su
  propio usuario del dashboard** (mismo login de Supabase Auth; el MCP guarda la sesión localmente y la refresca). Así la **RLS**
  aplica los mismos permisos que en el dashboard y cada borrador/equivalencia queda **atribuido a quien la hizo**.
  Nunca se usa la secret key ni una cuenta compartida.
- `.claude/skills/cotizar/SKILL.md`: **skill `/cotizar`**: el procedimiento (pasos 5–11), formato de la tabla de propuesta,
  cuándo preguntar, cómo registrar lo aprendido.
- **Reglas del rubro** (tabla `pricing_knowledge`, versionada; exportable a archivo): reglas y preferencias generales que la skill lee siempre.

**Tools del MCP `cotizador`:**
```ts
listar_pedidos_pendientes()                         → [{ id, cliente, tipo_cliente, renglones, recibido_at }]
leer_pedido({ id })                                 → renglones + adjuntos (URLs firmadas) + historial del cliente + listas usadas antes
buscar_equivalencias({ texto, contact_id? })        → [{ product_id, confirmaciones, ultima_vez, por_cliente }]
buscar_productos({ texto, atributos? })             → candidatos [{ codigo, descripcion, marca, unidad, score }]
ver_stock({ codigos[] })                            → [{ codigo, disponible, actualizado_at }]       // conector v1 Supabase / futuro ERP
ver_costo({ codigos[] })                            → [{ codigo, costo, actualizado_at }]            // idem
sugerir_alternativas({ codigo })                    → equivalentes con stock
leer_reglas_rubro()                                 → reglas vigentes
calcular_precios({ items[], price_list_id, iva_modo }) → líneas con precio, subtotal, IVA, total, margen   // usa src/lib/pricing.ts
guardar_borrador({ pedido_id, items[], price_list_id, iva_modo, validez, notas }) → quote (listo_para_aprobar)
                                                    //   con ERP: además crea el presupuesto en el ERP y guarda su número
registrar_equivalencia({ texto_cliente, product_id, contact_id? })
proponer_regla({ texto })                           → queda pendiente de que el humano la acepte
pedir_aclaracion({ pedido_id, pregunta })           → el bot envía la pregunta al cliente (validada: sin montos ni precios)
```

**Conector de stock/costo:**
```ts
interface StockCostProvider {
  buscar(texto, atributos?): Promise<Producto[]>;
  stock(codigos: string[]): Promise<Stock[]>;
  costo(codigos: string[]): Promise<Costo[]>;
  // presupuestos (opcional: solo si el proveedor lo soporta → habilita "Refrescar desde ERP")
  crearPresupuesto?(borrador): Promise<{ numero: string }>;
  leerPresupuesto?(numero: string): Promise<PresupuestoErp>;   // líneas: código, descripción, cantidad, precio; total; lista/IVA si los expone
}
// SupabaseProvider → tablas products (v1, prueba); sin métodos de presupuesto → el dashboard oculta el botón de refresh
// ErpProvider      → API/DB del ERP (futuro); mismo contrato, cero cambios en la skill
```

**Aprendizaje (cómo "aprende" la IA):** no se re-entrena ningún modelo; se acumula **memoria consultable**:
- `product_equivalences`: `texto_normalizado` → `product_id` (+ embedding del texto para variantes parecidas),
  `confirmaciones`, `correcciones`, `ultima_vez`, `contact_id?`. Se **confirma** automáticamente al aprobar cada presupuesto
  comparando la propuesta de Claude (`quote_items.propuesto_product_id`) con lo aprobado (`product_id`).
- `pricing_knowledge` (reglas del rubro): texto versionado; Claude puede **proponer** reglas, el humano las **acepta**.
- En cada cotización, la skill consulta primero equivalencias y reglas → menos búsquedas, más aciertos.
- Métrica: `% renglones aceptados sin cambios` por semana.

**Modificaciones desde el dashboard ("Refrescar desde ERP"):**
- Server Action `refrescarDesdeErp(quoteId)` (rol admin/vendedor): solo si `estado = listo_para_aprobar` (o una nueva revisión de un enviado).
  Lee `leerPresupuesto(numero)`, mapea códigos del ERP a `products`, crea una **nueva revisión** en `quote_revisions` con las líneas y precios del ERP,
  calcula el **diff** contra la revisión anterior y el **margen** con el costo actual (aviso si alguna línea queda bajo costo).
- La aprobación siempre congela la **última revisión**; `aprobado_snapshot` sale de ahí.
- Tras el refresh, los precios vienen del ERP (no de `pricing.ts`). `pricing.ts` sigue siendo la única fuente de precios **de lo que propone el sistema**.
- Los cambios de producto del diff se registran como correcciones en `product_equivalences`.
- **v1 sin ERP**: `pedirCambios(quoteId, indicaciones)` → `estado = en_cotizacion` + indicaciones guardadas; `leer_pedido` las devuelve y Claude genera la nueva revisión.

**Evolución a automático (v2):** el mismo procedimiento y el mismo MCP corren con el **Claude Agent SDK** en un worker,
apenas entra el pedido; el humano abre una propuesta ya armada y solo corrige. No cambia el modelo de datos.

### Superficies del dashboard
- **Inbox** (Supabase realtime): lista + hilo + composer + toggle IA/humano + ventana 24h + handoff + notas + ficha del cliente.
- **Pedidos**: pendientes de cotizar, en cotización, listos para aprobar (con antigüedad).
- **Aprobación**: vista previa exacta, costo/lista/margen/IVA, **número de presupuesto (= ERP)**, historial de revisiones con diff · **Aprobar** · **Refrescar desde ERP** · volver a la mesa con indicaciones · descartar.
- **Presupuestos**: estados y versiones; botones para mover etapa.
- **Clientes**: listado de seguimiento (estado automático desde la vista `client_overview` + override manual que vale hasta el próximo evento), búsqueda, filtros, próximo seguimiento y ficha editable `/clientes/[id]`.
- **Equivalencias y reglas**: revisar, corregir, borrar; aceptar reglas propuestas.
- **Catálogo**: tabla de prueba + importación CSV/Excel; luego estado de la conexión al ERP.
- **Settings**: WhatsApp/YCloud · Templates · OpenRouter · Business info · Listas de precios · IVA/redondeo · Días sin actividad de clientes · Equipo/roles · Logs.

### Modelo de datos (Supabase, objetivo)
Todas las tablas llevan `workspace_id` y **RLS**.

`workspaces` · `workspace_members` (user_id, rol: admin/vendedor/viewer) ·
`contacts` (teléfono E.164 único, nombre, **tipo_cliente**: consumidor_final/empresa/electricista, razón social, CUIT, tags, notas, estado_manual/estado_manual_at, proximo_seguimiento, seguimiento_nota) · `client_overview` (vista security_invoker: estado automático y efectivo por cliente) · `client_settings` (dias_inactividad) ·
`conversations` (estado, asignado, ventana_24h_hasta, ia_activa) · `messages` (in/out, tipo, media_url, wamid, batch_id) · `message_batches` ·
`quote_requests` (contact, conversation, renglones_crudos jsonb, adjuntos, estado: pendiente_cotizar/en_cotizacion/cotizado/descartado) ·
`products` (código, descripción, marca, categoría, unidad, múltiplo, stock, costo, costo_actualizado_at, atributos jsonb, embedding, activo) **(v1; luego caché del ERP)** ·
`catalog_imports` ·
`price_lists` ("Lista 1"…"Lista 8", **markup_pct**, aviso_sin_margen, activa) · `pricing_settings` (iva_pct, redondeo, validez_default) ·
`quotes` (quote_request_id, **numero** (= número del ERP cuando hay ERP), **revision_actual**, **pedido_cambios** (texto, v1), **price_list_id**, **iva_modo**: mas_iva/iva_incluido, estado: borrador/en_cotizacion/listo_para_aprobar/enviado/en_negociacion/aceptado/ganado/perdido, motivo_perdida, total, validez_hasta, aprobado_por, aprobado_at, **aprobado_snapshot** jsonb, enviado_at, wamid_envio) ·
`quote_revisions` (quote_id, revision, origen: claude/erp, líneas jsonb, total, diff jsonb vs anterior, creado_por, creado_at) ·
`quote_items` (líneas de la revisión actual: renglon_cliente, **propuesto_product_id**, product_id, cantidad, costo_snapshot, markup_snapshot, precio_unitario, sin_stock, alternativa_de, confianza, origen: equivalencia/regla/busqueda/manual) ·
`product_equivalences` (texto_normalizado, embedding, product_id, contact_id?, confirmaciones, correcciones, ultima_vez, creado_por) ·
`pricing_knowledge` (regla, estado: propuesta/vigente/archivada, versión, autor) ·
`business_info` · `prompts` + `prompt_versions` · `templates` ·
`integrations` (YCloud, OpenRouter: tokens cifrados) ·
`jobs` (cola con retries) · `logs`/`events` (incluye tool calls del MCP cotizador).

> **Snapshots**: costo y markup se copian en `quote_items` al cotizar; un presupuesto enviado no cambia si cambia el costo.
> **Costos**: solo visibles para roles con permiso (en dashboard y en Claude Code); el **bot (OpenRouter) nunca recibe costos ni listas**.

`src/lib/pricing.ts` (puro, testeable, usado por el MCP y por el dashboard):
`calcularPresupuesto({ items: [{ costo, cantidad }], markupPct, ivaModo, ivaPct, redondeo })` → líneas, subtotal, IVA, total, margen.
Es la **única** fuente de precios del sistema.

---

## 2. Cómo arrancar (día 1)

> El repo ya está scaffoldeado (Next 16 + Supabase SSR + auth + Vercel).
> Estrategia: **empezar por la mesa de cotización**, que es lo más valioso y se puede probar sin WhatsApp,
> cargando pedidos de ejemplo a mano. Después conectar el bot y el envío.

1. **Migraciones mínimas** con RLS: `workspaces`, `workspace_members`, `contacts`, `quote_requests`, `products`, `price_lists` (seed de las 8), `pricing_settings`, `quotes`, `quote_items`, `product_equivalences`, `pricing_knowledge`.
2. **Cargar `products`** con una exportación real del ERP (CSV) para probar.
3. **`src/lib/pricing.ts`** con tests.
4. **MCP `cotizador`** (`mcp/cotizador/`) con login por usuario (Supabase Auth) + `SupabaseProvider` + registro en `.mcp.json`.
5. **Skill `/cotizar`** + primeras reglas del rubro. Probar con 10–20 pedidos reales históricos (copiados de WhatsApp) y medir aciertos.
6. **Aprobación en dashboard** (vista previa + Aprobar) + **"Volver a la mesa" con indicaciones** + revisiones + aprendizaje al aprobar.
7. **Webhook YCloud** → bot: alta del cliente (nombre + tipo con botones) → registro del pedido → envío del aprobado.
8. **Clientes**: listado de seguimiento con estado automático + override manual, filtros y próximo seguimiento (CRM propio en Supabase; HubSpot eliminado).
9. **Capas siguientes**: buffer inteligente → audio/imagen/PDF → inbox completo + handoff → ventana 24h + templates → PDF del presupuesto → pantalla de equivalencias → conector ERP (stock/costo + **crear/leer presupuestos → "Refrescar desde ERP"**) → pre-cotización automática (Agent SDK).

---

## 3. Conocimiento ya disponible de YCloud (reusar)

De una integración previa en producción:
- **Shape inbound YCloud**:
  ```
  body.whatsappInboundMessage = { from:"+54…", to:"+54…", type:"text|audio|image|document|interactive",
                                  text:{ body }, customerProfile:{ name }, wamid, … }
  ```
- **Envío de plantilla**: `POST https://api.ycloud.com/v2/whatsapp/messages` (header de auth), idioma `es` (NO `es_AR`), components/body parameters planos.
- **Gotchas**: ventana 24h; normalización de celular (a veces sin `+`; en Argentina ojo con el `9` de móviles); usar `es` como idioma.
- **A verificar**: mensajes interactivos con **botones de respuesta** (para el tipo de cliente) y su shape de respuesta.

---

## 4. Decisiones de arquitectura

- **Dos IAs con roles distintos**: el **bot** (OpenRouter) conversa con el cliente y nunca ve costos; **Claude en Claude Code** cotiza con acceso a stock/costo a través de tools acotadas.
- **Precios fuera del LLM**: `pricing.ts` es la única fuente; lista e IVA los elige el humano.
- **Aprobación humana como guardrail duro; envío por el bot**: aprobar = Server Action con rol `admin`/`vendedor` vía `getCurrentUser()` + RLS → congela `aprobado_snapshot` → `enviarPresupuestoAprobado(quoteId)` por YCloud (idempotente).
- **Aprendizaje por memoria, no por re-entrenamiento**: equivalencias + reglas del rubro, alimentadas por cada aprobación.
- **Conector de stock/costo intercambiable** (`StockCostProvider`): Supabase hoy, ERP mañana.
- **Modificaciones: el ERP es el editor**. El dashboard no tiene editor de líneas; trae la versión nueva con "Refrescar desde ERP" (mismo número, nueva revisión, diff). Hasta tener ERP: "Volver a la mesa" con indicaciones.
- **CRM propio en Supabase** (reemplaza a HubSpot desde 2026-11-25): el estado del cliente se deriva de pedidos, presupuestos y mensajes; las etapas comerciales del presupuesto las mueve el humano (negociación también automática al enviar una versión 2+). El override manual del estado vale hasta el próximo evento.
- **Cumplimiento Meta**: fuera de ventana, solo templates (override admin con warning).
- **Multi-tenant preparado**: `workspace_id` + RLS en todo.
- **Roles v1**: Admin · Vendedor · Viewer, **los mismos en el dashboard y en Claude Code** (el MCP usa la sesión del usuario). Ver BRIEF §17.

---

## 5. Decisiones cerradas y pendientes

**Cerradas:**
- **Quién cotiza**: los mismos usuarios que acceden al dashboard. Cada uno instala Claude Code, el MCP `cotizador` y la skill `/cotizar` (todo versionado en este repo) y entra con su login.
- **Dónde se aprueba**: **solo en el dashboard**. Claude Code puede *listar* presupuestos listos para aprobar, pero no tiene ninguna tool de aprobación ni de envío.

**Pendiente:**
- **ERP**: todavía no definido. v1 funciona con la tabla de Supabase cargada por CSV/Excel; cuando se defina el ERP se implementa un `ErpProvider` con el mismo contrato (`StockCostProvider`) sin tocar la skill ni el flujo.
  Para el refresh hace falta que el ERP permita **crear y leer presupuestos por número**; si solo expone stock/costo, el presupuesto se carga a mano en el ERP y se vincula ingresando su número en el dashboard.
