---
proyecto: Agente de ventas por WhatsApp — Materiales eléctricos
estado: brief de producto v3 — cotización asistida por Claude Code con aprendizaje de equivalencias
actualizado: 2026-11-22
relacionado: ARQUITECTURA-OBJETIVO.md
---

# Agente de ventas por WhatsApp para un negocio de materiales eléctricos

> **No es "solo un bot".** Son tres piezas que trabajan juntas:
> 1. **Bot de WhatsApp**: recibe al cliente, le pide **nombre y tipo de cliente** (consumidor final · empresa · electricista),
>    recibe el pedido de presupuesto y lo deja registrado.
> 2. **Mesa de cotización en Claude Code** ⭐: una IA (Claude) toma el pedido, que nunca coincide exacto con los códigos y
>    descripciones del sistema, **consulta stock y costo**, **propone los ítems a cotizar** y **aprende** de cada corrección del humano.
>    El humano define la **lista de precios** y si va **+ IVA o IVA incluido**.
> 3. **Aprobación y envío**: el humano aprueba y **el bot le envía el presupuesto al cliente**. Sin aprobación no sale ningún precio.

## Qué es (definición corta para el agente)
- Webapp **tipo WhatsApp Web** para gestionar conversaciones con clientes.
- Bot de WhatsApp con IA, **modo automático** y **modo humano**.
- **Alta del cliente por el bot**: pregunta el **nombre** y el **tipo de cliente**: *consumidor final · empresa · electricista*.
- **Registro del pedido**: texto, audio, foto de una lista escrita a mano, PDF o planilla → pedido pendiente de cotizar.
- **Mesa de cotización en Claude Code**: matching pedido → productos, **stock** y **costo**, propuesta de ítems, alternativas.
- **Memoria de equivalencias**: "lo que pide el cliente" ↔ "el producto de mi stock", que crece con cada cotización confirmada.
- **8 listas de precios** (markup sobre costo). **La lista la elige el humano** en cada presupuesto, viendo el tipo de cliente.
- **IVA**: el humano decide en cada presupuesto si los precios van **+ IVA** o **IVA incluido**.
- **Modificaciones antes de aprobar**: el usuario edita el presupuesto en el **ERP** (mismo número) y en el dashboard aprieta **"Refrescar desde ERP"**.
- **Aprobación humana obligatoria**; una vez aprobado, **el bot envía el presupuesto** por WhatsApp.
- **Clientes (CRM propio en Supabase)**: ficha del cliente + tipo + estado de seguimiento comercial calculado desde pedidos, presupuestos y mensajes.
- Cumplimiento de **ventana de 24h y templates de Meta**.

## Decisiones fijas (NO re-discutir en el plan)
| Tema | Decisión |
|------|----------|
| Proveedor WhatsApp | **YCloud (único)**, sin Kapso ni Meta directo, por simplicidad |
| LLM del bot | **OpenRouter** (gateway; modelo por tarea: conversación, extracción del pedido, visión/OCR) |
| Motor de cotización | **Claude vía Claude Code** (sesión interactiva de cada usuario del dashboard, con su propio login). Diseñado para poder correr más adelante en forma automática con el **Claude Agent SDK**, usando las mismas tools y la misma memoria |
| Stack | Next.js 16 (App Router) + React 19 + Tailwind v4 + **Supabase** (auth + Postgres + RLS) + **Vercel**; ya scaffoldeado en este repo |
| Fuente de stock y costo | **v1: tablas en Supabase** (prueba). **Futuro: ERP (todavía no definido)**, detrás de la misma interfaz de tools (no cambia el flujo) |
| Tipos de cliente | **Consumidor final · Empresa · Electricista**, preguntados por el bot al inicio |
| Listas de precios | **8 listas** con markup fijo (ver §7). **No hay lista automática**: la elige el humano en cada presupuesto |
| Fórmula de precio | **Markup sobre costo**: `precio = costo × (1 + markup%)`; no es margen sobre venta. La calcula **código**, no la IA |
| IVA | **Decisión humana por presupuesto**: + IVA o IVA incluido |
| Aprobación | **Solo desde el dashboard**. Claude Code no puede aprobar ni enviar |
| Modificaciones | **Se editan en el ERP** y se traen con **"Refrescar desde ERP"** (mismo número de presupuesto). Sin editor de líneas propio en el dashboard |
| Envío del presupuesto | **Nunca** sin aprobación humana explícita; tras aprobar, **lo envía el bot** desde el número del negocio |
| CRM | **Propio, en Supabase** (pantalla *Clientes*, ver §10). Reemplaza a HubSpot (2026-11-25), que a su vez había reemplazado a HighLevel |
| Multi-tenancy | Esquema con `workspace_id` desde el diseño, pero **v1 opera un solo negocio** |

> Cambios respecto de la base original: **HighLevel → HubSpot → CRM propio en Supabase**; fuera de alcance **agendamiento de citas** y **modo setter**.
> La "calificación" pasa a ser **el tipo de cliente que declara el propio cliente**; el "agendar" pasa a ser **cotizar**.

## Onboarding (wizard)
1. **Información del negocio**: rubro, horarios, zona de entrega, formas de pago, retiro/envío.
2. **Listas de precios**: las 8 listas con su markup; redondeo; validez por defecto del presupuesto.
3. **Cargar stock y costos** (tabla de productos en Supabase, importación CSV/Excel).
4. **Conectar YCloud** (credenciales) + número.
5. **OpenRouter API key.**
6. **Preparar Claude Code** para la mesa de cotización (MCP del cotizador + skill `/cotizar`, ver ARQUITECTURA §1).
→ Agente activo.

---

## MÓDULOS

### 1. Inbox conversacional
Layout estilo **WhatsApp Web**: lista de conversaciones a la izquierda, conversación activa a la derecha, controles IA/humano arriba.
- Lista: **búsqueda, filtros, etiquetas, tipo de cliente, estado del pedido/presupuesto, último mensaje, hora**.
- Conversación: **historial completo, eventos del sistema, pedidos y presupuestos asociados**.
- **Composer**: texto, audio, imágenes, documentos y **templates aprobados**.
- **Estado visible de la ventana de 24h**.
- Botón **encender/apagar IA** por conversación y botón **"derivar a humano"**.
- **Notas internas** (no visibles para el cliente).
- Panel lateral: **ficha del cliente** (nombre, tipo, datos fiscales, historial de presupuestos, link a la ficha completa en *Clientes*).

### 2. Buffer y agrupación inteligente
Los pedidos llegan **en varios mensajes** ("hola", "necesito presupuesto", foto de la lista, "ah y 3 térmicas de 20"). El sistema espera y **junta el pedido completo**.
- **Delay configurable** (p.ej. 15–60 s), mayor si llega imagen, audio o documento; se **reinicia** mientras sigan llegando mensajes.
- El lote se procesa como **un solo pedido**: texto + audio transcrito + OCR de imágenes + contenido de PDF/planilla.
- **Logs** de qué mensajes formaron cada lote.

### 3. Modos IA / humano (state machine)
**Estados de la conversación:** IA activa · Humano activo · Handoff pendiente · Esperando respuesta del cliente · **Pedido en cotización** · Pausada · Cerrada.
- IA activa: saluda, toma nombre y tipo de cliente, recibe el pedido, confirma que se está cotizando, responde consultas generales (horarios, dirección, formas de pago).
- IA apagada: el humano responde desde la webapp o el celular (coexistencia móvil + Cloud API).
- **Deriva a humano** ante: reclamo/enojo, pedido de hablar con una persona, negociación de precio, consulta técnica de instalación.
- Mientras el pedido está en cotización, si el cliente pregunta "¿y el presupuesto?", el bot responde que **se está preparando**; **nunca adelanta precios**.

### 4. Alta del cliente y recepción del pedido (bot)
**Primer contacto** (si el cliente no está registrado o le faltan datos):
1. El bot saluda y pregunta el **nombre**.
2. Pregunta el **tipo de cliente** con tres opciones (botones de respuesta de WhatsApp): **Consumidor final · Empresa · Electricista**.
3. Si responde *Empresa*: pide **razón social** y **CUIT** (opcional en v1; se puede completar después).
- Se guarda en la ficha del cliente (Supabase). A los clientes conocidos no se les vuelve a preguntar.
- El humano puede corregir el tipo en cualquier momento.

**Recepción del pedido:**
- El bot junta el pedido (buffer) y hace una **extracción preliminar** de renglones: *texto tal cual lo pidió el cliente · cantidad · unidad*, sin intentar elegir productos.
- Crea el **pedido de cotización** (estado *pendiente de cotizar*), el cliente pasa a *Pendiente de cotizar* en **Clientes** y se **notifica al equipo**.
- Le confirma al cliente que recibió el pedido y que le van a enviar el presupuesto.
- Si el cliente agrega cosas después, se suman al mismo pedido mientras no esté enviado.

### 5. Mesa de cotización en Claude Code ⭐ (núcleo)
Es la **interfaz entre el pedido recibido y la propuesta al cliente**. **Cada usuario del dashboard** trabaja en **Claude Code**, logueado con su mismo usuario, con una skill/comando (`/cotizar`), y Claude hace el trabajo pesado:

1. **Toma el pedido** pendiente: renglones del cliente, adjuntos originales (foto/PDF), **tipo de cliente** y su historial.
2. **Interpreta cada renglón** con criterio del rubro: sección de cable en mm², amperaje, polos, curva, marca, unidad (metro/rollo/caja). Normaliza jerga ("térmica" = interruptor termomagnético, "disyuntor" = diferencial, "cajita" = caja de embutir…).
3. **Busca en la memoria de equivalencias** primero (lo que ya se aprendió de cotizaciones anteriores) y después en el **catálogo**.
4. **Consulta stock y costo** de los candidatos.
5. **Propone los ítems a cotizar** en una tabla:

   | Pedido del cliente | Producto propuesto (código · descripción) | Cant. | Stock | Costo | Confianza | Origen |
   |---|---|---|---|---|---|---|
   | "10 m cable 2,5 celeste" | 123456 · Cable unipolar 2,5 mm² celeste | 10 m | 300 m | $… | alta | equivalencia confirmada 7× |
   | "térmica 2x20" | 789012 · TM bipolar 20 A curva C | 1 | 0 | $… | media | búsqueda nueva |

   Con **alternativas** cuando no hay stock o la confianza es baja, y **dudas marcadas** que necesitan aclaración del cliente.
6. **El humano corrige conversando** ("no, en térmicas usá la marca X", "el 2,5 es rollo de 100 m", "sacá el ítem 4").
7. Si falta un dato del cliente, el humano puede pedir que **el bot le haga una pregunta de aclaración** (texto sin precios).
8. El humano **elige la lista de precios** (Claude le muestra el **tipo de cliente** y la lista usada en presupuestos anteriores como referencia) y **+ IVA o IVA incluido**.
9. Los precios los calcula la **función de precios** del sistema (Claude la invoca; no hace cuentas por su cuenta).
10. Claude **guarda el borrador** del presupuesto como *listo para aprobar* y **registra lo aprendido**.

**Reglas de la mesa:**
- Claude **ve costos, stock y markups** (es una herramienta interna del negocio), pero **no puede enviar nada con precio al cliente**: solo guarda borradores.
- Las consultas a stock/costo van por **tools acotadas** (buscar producto, ver stock, ver costo, guardar borrador, registrar equivalencia), **no SQL libre** contra la base.
- Funciona igual con la **tabla de Supabase de prueba** que con el **ERP** a futuro: solo cambia el conector detrás de las tools.

### 6. Aprendizaje: memoria de equivalencias ⭐
El objetivo es que **cada cotización haga más precisa la siguiente**.
- **Equivalencias**: `texto del cliente (normalizado)` → `producto`, con contador de confirmaciones, última fecha y quién confirmó. Ej.: "cable 2.5 celeste", "cable de 2,5 azul claro", "2,5 celeste" → mismo código.
- **Se aprende al aprobar**: cada renglón del presupuesto aprobado **confirma** una equivalencia (o la crea). Si el humano **corrigió** la propuesta de Claude, se guarda también el error (propuesto X → correcto Y) para no repetirlo.
- **Reglas del rubro / preferencias del negocio** (más generales que una equivalencia): "en térmicas, por defecto marca X", "el cable se cotiza por rollo salvo que pidan metros", "si piden 'caño' sin más, preguntar diámetro". Se guardan en un **documento de reglas versionado** que Claude consulta en cada cotización y que el humano puede revisar y editar.
- **Confianza**: equivalencias con muchas confirmaciones se proponen con confianza *alta*; las nuevas o corregidas recientemente, *media/baja*.
- **Equivalencias por cliente** (opcional): un cliente que siempre pide "lo de siempre" o usa nombres propios.
- **Mantenimiento**: listado de equivalencias en el dashboard para revisar, corregir o borrar las malas; alerta si una equivalencia apunta a un producto inactivo o sin stock hace mucho.
- **Medición**: % de renglones propuestos que el humano aceptó sin cambios (debería subir con el tiempo).

### 7. Listas de precios, IVA y armado del presupuesto
**Listas** (markup sobre costo, `precio = costo × (1 + markup)`):

| Lista | Markup | Precio para costo $100 |
|-------|--------|------------------------|
| Lista 1 | 40 % | $140 |
| Lista 2 | 50 % | $150 |
| Lista 3 | 60 % | $160 |
| Lista 4 | 70 % | $170 |
| Lista 5 | 15 % | $115 |
| Lista 6 | 20 % | $120 |
| Lista 7 | 30 % | $130 |
| Lista 8 | 0 % | $100 (al costo) |

- **La lista la elige el humano** para cada presupuesto. Para decidir ve: **tipo de cliente**, historial del cliente y lista usada en sus presupuestos anteriores. No hay asignación automática.
- La lista se aplica a **todo el presupuesto**; las excepciones por línea se hacen editando el precio de esa línea.
- **Lista 8 (0 %)** muestra un aviso de "venta sin margen" antes de confirmar.
- **IVA**: el humano elige **+ IVA** (precios netos, el IVA se suma al total) o **IVA incluido** (precios finales). Alícuota configurable (p.ej. 21 %).
- **Redondeo** configurable. **Validez** del presupuesto: valor por defecto configurable, editable por presupuesto.
- Condiciones: forma de pago, retiro / envío, plazo para ítems sin stock.
- Resumen interno (solo equipo): costo total, margen resultante, lista aplicada.

### 8. Aprobación humana ⚠️ (obligatoria)
Ningún presupuesto sale sin pasar por acá.
- **La aprobación se hace solo en el dashboard**: bandeja de presupuestos listos para aprobar. (Claude Code puede listarlos, pero no aprobarlos ni enviarlos.)
- **Vista previa exacta** del mensaje (y PDF) que va a recibir el cliente.
- Muestra costo, lista, markup, margen e IVA elegido.
- Acciones: **Aprobar** (el bot lo envía) · **Refrescar desde ERP** · Volver a la mesa de cotización (con indicaciones) · Descartar.
- Se registra **quién aprobó y cuándo**.

#### Modificaciones del presupuesto propuesto por Claude
Se busca lo más simple posible: **el ERP es el editor** y el dashboard solo trae la versión nueva.

1. Al guardar el borrador, el presupuesto se **crea también en el ERP** y ambos comparten el **mismo número** (lo asigna el ERP). El dashboard lo muestra bien visible.
2. Si el usuario quiere cambiar algo (cantidades, productos, precios, sacar o agregar líneas, otra lista), **entra al ERP en paralelo**, abre el presupuesto con ese número y lo modifica ahí.
3. Vuelve al dashboard y aprieta **"Refrescar desde ERP"**: el sistema lee el presupuesto del ERP por número y **reemplaza las líneas, precios y totales** por los del ERP.
4. El dashboard muestra **qué cambió** respecto de la versión anterior (líneas agregadas, quitadas o modificadas, total anterior → nuevo) y recalcula el **margen** con el costo actual.
5. La **vista previa** se actualiza y el usuario **aprueba** la versión refrescada (o refresca de nuevo si sigue editando).

**Reglas:**
- **Mismo número, nueva revisión**: cada refresh guarda una revisión (rev. 1, 2, 3…) para ver el historial; al cliente le llega siempre la última aprobada.
- **Después del refresh, los precios son los del ERP** (el ERP manda). El sistema igual avisa si alguna línea queda **por debajo del costo**.
- **Solo se puede refrescar antes de aprobar.** Si el presupuesto ya se envió y el cliente pide cambios, se edita en el ERP, se refresca y se **aprueba de nuevo**; el bot envía "Presupuesto #N (actualizado)" y el deal pasa a *Negociación y Ajustes*.
- **Aprendizaje**: los cambios de producto que se hagan en el ERP cuentan como **correcciones** a la propuesta de Claude y alimentan la memoria de equivalencias, igual que las correcciones hechas en Claude Code.
- Si el número no existe en el ERP o la lectura falla, el presupuesto queda como estaba y se muestra el error.

**Mientras el ERP no esté conectado (v1):** las modificaciones se piden desde el dashboard con **"Volver a la mesa de cotización"** más un campo de texto con las indicaciones ("cambiar las térmicas por marca X", "sacar el ítem 4"). El pedido vuelve a la lista de pendientes y, al correr `/cotizar`, Claude aplica esas indicaciones y guarda una nueva revisión con el mismo número.

### 9. Envío y seguimiento del presupuesto
- **Lo envía el bot**, en la misma conversación, apenas el humano aprueba. Si la ventana de 24h está cerrada, usa el template aprobado de "presupuesto listo".
- El bot envía **exactamente** la versión aprobada, **una sola vez**. Si el cliente pide cambios, se modifica (en el ERP + refresh, o en la mesa de cotización), se crea una **nueva revisión con el mismo número** y vuelve a aprobación.
- Formato: **mensaje formateado** y, opcional, **PDF** con número de presupuesto, datos del cliente, líneas, total, condición de IVA y validez.
- Respuestas del cliente ("dale, lo confirmo", "está caro", "¿me lo dejan en X?") → **se derivan al humano**; el bot no negocia.
- **El cierre lo decide el humano**: él marca si el presupuesto pasa a negociación, aceptado, ganado o perdido. No hay vencimientos que muevan etapas solos; la validez es informativa (y puede generar un aviso interno).

### 10. Clientes y seguimiento comercial (Supabase)
El CRM vive en la plataforma (tabla `contacts` + vista `client_overview`). Menú **Clientes**: listado con búsqueda (nombre, razón social, teléfono, CUIT), filtros por estado, tipo y seguimiento, y ficha editable por cliente.
- **Una fila por cliente**; el estado sale de su pedido/presupuesto activo más reciente y de los mensajes.

| Estado | Cuándo |
|--------|--------|
| **Calificando** / **Sin pedido** | El bot está pidiendo datos / cliente sin pedido activo |
| **Pendiente de cotizar** · **Cotizando** · **Para aprobar** | Pedido registrado · en la mesa · listo para aprobar |
| **Cotizado – esperando respuesta** | Presupuesto enviado y el cliente no escribió después |
| **Cliente respondió** | El cliente escribió después del envío |
| **En negociación** · **Aceptado** · **Ganado** · **Perdido** | Etapa del presupuesto (la mueve el humano; *negociación* también al enviar una versión 2+) |
| **Sin actividad** | Esperando al cliente y sin movimientos en N días (Configuración → Negocio, default 15) |

- **Automático + override manual**: el vendedor puede fijar el estado a mano (auditado); vale hasta el próximo evento (mensaje del cliente, pedido o cambio en el presupuesto). Si elige *negociación/aceptado/ganado/perdido* y el presupuesto activo lo admite, se mueve la etapa del presupuesto.
- **Próximo seguimiento**: fecha + nota por cliente; filtro "para hoy / vencidos".
- Viewer: solo lectura. Nunca se muestran costos, markups ni márgenes.

### 11. Catálogo, stock y costos (fuente de datos)
- Producto: **código · descripción · marca · categoría · unidad de venta · múltiplo** (p.ej. rollo de 100 m) · **stock · costo · fecha de actualización del costo** · activo.
- **v1**: tabla en Supabase, cargada por **importación CSV/Excel** (exportada del ERP), para probar.
- **Futuro**: **conexión al ERP** (stock y costo en vivo **+ crear y leer presupuestos por número**, necesario para el refresh) detrás de las mismas tools; el ERP pasa a ser la fuente de verdad y la tabla de Supabase queda como caché o se elimina.
- **Alerta de costo desactualizado** (configurable).
- El **costo, el markup y el número de lista nunca se muestran al cliente**.

### 12. Información del negocio
Contexto **estructurado**, separado del prompt: nombre · rubro · horarios · dirección · zona y costo de envío · formas de pago · políticas · marcas que trabaja · FAQs · tono · qué puede y qué no puede prometer el bot.

### 13. Custom prompting (sin tocar código)
- Prompt del **bot** (global + por tarea: alta del cliente, recepción del pedido, respuestas generales).
- Instrucciones de la **mesa de cotización** (skill `/cotizar`) + **documento de reglas del rubro** (§6).
- **Draft vs published** + historial + playground.
- **Guardrails del bot**: no dar precios · no revelar costos ni listas · no confirmar stock · no prometer plazos no configurados · derivar ante dudas técnicas de instalación.

### 14. Tools
**Bot (OpenRouter):** guardar nombre/tipo de cliente · registrar renglones del pedido · etiquetar · validar ventana 24h · elegir template · transferir a humano · nota interna.
**Mesa de cotización (Claude Code, vía MCP del cotizador):** listar pedidos pendientes · leer pedido + adjuntos · buscar equivalencias · buscar productos · ver stock · ver costo · sugerir alternativas · calcular precios (lista + IVA) · guardar borrador · registrar equivalencia/regla · pedir aclaración al cliente (vía bot, sin precios).
**Requisitos:** logs de cada tool call · ninguna tool de la IA envía precios al cliente.

### 15. Templates y cumplimiento Meta ⚠️
- Ventana **abierta (<24h)** → mensajes libres. Ventana **cerrada** → **solo templates aprobados** (p.ej. "Tu presupuesto #{{1}} está listo").
- UI muestra **dentro/fuera de ventana**; el humano no puede forzar texto libre fuera de ventana (salvo override admin con warning).
- Gestión de templates: crear · editar/clonar · enviar a validación · estados · sincronizar · validación estricta de variables/idioma/nombre.

### 16. Panel de configuración
WhatsApp/YCloud · Templates · OpenRouter · Business info · **Listas de precios** · **IVA y redondeo** · **Catálogo / conexión de stock** · **Equivalencias y reglas del rubro** · Prompting · **Días sin actividad de clientes** · Handoff y notificaciones · Equipo/roles · Logs.

### 17. Roles y permisos (mínimo v1)
**Roles:** Admin · Vendedor · Viewer: los **mismos usuarios y permisos** en el dashboard y en la mesa de cotización de Claude Code.
**Permisos:** encender/apagar IA · responder manualmente · **usar la mesa de cotización** · **refrescar desde ERP / pedir cambios** · **aprobar presupuestos** · **ver costos y márgenes** · **editar listas** · editar/borrar equivalencias · importar catálogo · mover etapas · editar prompts/templates · ver logs.

### 18. Observabilidad
Mensajes entrantes · lotes del buffer · alta de cliente · pedido registrado · **propuesta de Claude vs versión aprobada** (aciertos/correcciones) · equivalencias creadas/confirmadas · lista e IVA elegidos · **refresh desde ERP (quién, cuándo, diff)** · aprobación (quién/cuándo) · envío · cambios de etapa · cambios de estado/seguimiento de clientes · errores de template/envío · costo de tokens.

---

## LISTA MAESTRA

### Core v1
- Inbox tipo WhatsApp Web con toggle IA/humano y handoff.
- Bot: alta del cliente (nombre + tipo con botones) y recepción del pedido (texto, audio, imagen, PDF).
- Buffer inteligente.
- **Mesa de cotización en Claude Code** con tools acotadas sobre stock/costo en Supabase.
- **Memoria de equivalencias** + documento de reglas del rubro.
- **8 listas de precios elegidas por el humano** + IVA a elección + redondeo.
- Bandeja de aprobación con vista previa exacta.
- Pedir cambios desde el dashboard: "Volver a la mesa de cotización" con indicaciones (v1); **"Refrescar desde ERP"** cuando el ERP esté conectado.
- **Envío automático por el bot tras aprobar.**
- Clientes: listado con estado de seguimiento automático (+ override manual), búsqueda, filtros, ficha editable y próximo seguimiento.
- Ventana de 24h, bloqueo fuera de ventana y templates.

### Nice to have v1.5
PDF del presupuesto · pantalla de mantenimiento de equivalencias · métrica de aciertos de la IA · alertas de costo desactualizado · aviso interno de presupuestos por vencer · dashboard (pedidos, tiempo de cotización, tasa de cierre, margen por lista).

### v2
**Conexión al ERP** (stock y costo en vivo + presupuestos por número → **"Refrescar desde ERP"**) · **pre-cotización automática** con Claude Agent SDK (la propuesta ya está lista cuando el humano abre el pedido) · conversión de presupuesto ganado en pedido/remito en el ERP · link de pago · multi-sucursal (stock por depósito) · multi-número.

---

## Pendiente para la sesión de plan
- [ ] Definir la estructura de la tabla de prueba de productos (columnas, unidades, códigos) a partir de una exportación actual de stock y costos.
- [ ] **ERP: todavía no definido.** Cuando se elija, ver cómo expone stock y costo **y si permite crear y leer presupuestos por número** (API, base de datos, exportación) → conector `ErpProvider`. Es requisito para el refresh.
- [ ] Docs oficiales: YCloud (webhooks, envío, botones interactivos, templates), OpenRouter, Claude Code (skills, MCP) y Claude Agent SDK.
- [ ] Esquema Supabase con RLS (ver ARQUITECTURA §1).
- [ ] Primer set de **reglas del rubro** (marcas preferidas, unidades de venta, cómo cotizar cables).

## Notas
- **Media entrante:** texto · audio · imagen · PDF · Excel. **Saliente:** texto · botones · documento (PDF) · template.
- **Markup vs margen:** Lista 7 (markup 30 %) sobre costo 100 → precio 130 (margen sobre venta ≈ 23 %). La UI muestra los dos.
