# Plan para dejar operativo el agente de ventas por WhatsApp de Coblactric

**Fecha:** 5 de diciembre de 2026 (versión 2: se agregan marca Coblactric, más números, frases con clientes, seguridad y permisos, Cotizador, diseño visual, conexión con el ERP y opciones más baratas de IA)

## Dónde estamos

El sistema ya está **construido y publicado**: la base de datos está en internet, la aplicación también, y WhatsApp (YCloud) y la IA (OpenRouter) ya están conectados. Ya se hicieron pruebas: hay 52 mensajes, 7 pedidos y 5 presupuestos de prueba.

Lo que falta es **ponerlo a punto con datos reales y con la identidad de Coblactric, terminar el Cotizador, cerrar los temas de seguridad, probarlo con la gente que lo va a usar y encenderlo con cuidado**.

| Pieza | Estado |
|---|---|
| Aplicación y base de datos en internet | ✅ Listo |
| WhatsApp e IA conectados | ✅ Listo |
| 8 listas de precios e información del negocio | ✅ Cargado (falta revisarlo) |
| Catálogo de productos | ⚠️ Solo 103 productos de muestra |
| Reglas del rubro y equivalencias | ⚠️ Muy pocas (4 reglas, 10 equivalencias) |
| Frases y reglas del bot con clientes | ⚠️ Son las de fábrica, falta revisarlas con Coblactric |
| Marca Coblactric (nombre, logo, colores) | ❌ La app y los mensajes todavía usan un nombre genérico |
| Varios números de WhatsApp | ⚠️ El sistema ya lo permite, falta conectar los demás números |
| Cotizador en el panel web | ⚠️ En construcción (cambios hechos, sin publicar) |
| Conexión con el ERP de Coblactric | ❌ Hoy stock y costos se cargan a mano con un archivo |
| Seguridad y permisos | ⚠️ Falta revisión |
| Costo de la IA | ⚠️ Funciona con OpenRouter; falta medir el gasto real y comparar opciones más baratas |
| Botón para apagar la IA en todas las conversaciones | ❌ No existe: hoy se apaga conversación por conversación |
| Mensajes plantilla aprobados por Meta | ❌ No hay ninguno |
| Usuarios del equipo | ❌ Solo existe el administrador |
| Envío real de mensajes | ❌ Está en "modo simulación" |

---

## Los pasos

El orden importa: la **marca** y las **frases** van antes de las **plantillas**, porque Meta aprueba cada plantilla con su texto exacto, y si después se cambia hay que volver a pedir la aprobación (en cada número).

### Paso 1: Pasar todo a Coblactric (3 a 5 días)
Que el cliente sienta que habla con Coblactric, y que el equipo vea Coblactric en su pantalla.
- **Nombre del número en WhatsApp:** que cada número muestre "Coblactric" (Meta revisa y aprueba ese nombre; puede tardar unos días).
- **Lo que dice el bot:** saludo, presentación y despedida con el nombre de Coblactric. Se edita en Configuración → Información del negocio y Prompts.
- **Plantillas:** redactarlas ya con el nombre de Coblactric (ver Paso 4).
- **Presupuesto que recibe el cliente:** encabezado, datos de contacto y condiciones de Coblactric.
- **Correos del sistema** (invitaciones, recuperar contraseña): remitente y texto de Coblactric.
- **La aplicación:** nombre en la pestaña del navegador y en el ingreso (el logo y los colores van en el Paso 8).

**Está listo cuando:** en ningún mensaje, correo ni pantalla aparece el nombre genérico de antes.

### Paso 2: Cargar los datos reales (1 semana)
Si la IA no conoce los productos, no puede cotizar bien.
- Exportar del sistema actual **todo** el catálogo con stock y costos, y cargarlo. Mientras no esté la conexión con el ERP (Paso 13), este archivo se vuelve a cargar con la frecuencia que se acuerde (por ejemplo, todos los días a la mañana).
- Revisar con el dueño las 8 listas de precios, el IVA, el redondeo y cuántos días vale un presupuesto.
- Completar la información del negocio: horarios, zonas de entrega, formas de pago, retiro o envío.
- Escribir las **reglas del rubro** con quien más sabe de ventas: marcas preferidas, cómo se vende el cable (por metro o por rollo), qué productos se reemplazan por cuáles.

**Está listo cuando:** se buscan 20 productos que piden seguido y aparecen todos, con el precio correcto.

### Paso 3: Revisar las reglas y las frases del bot con los clientes (3 a 5 días)
Lo que el bot dice es la cara de Coblactric. Se revisa con el dueño y con quien más atiende clientes hoy.
- **Un libreto con las situaciones de siempre** y cómo se responde en cada una: saludo, preguntas por el nombre y el tipo de cliente (particular, electricista, empresa), "¿tienen stock?", "¿cuánto sale?", "¿cuándo me lo mandan?", reclamos, audios y fotos de listas, pedidos confusos.
- **Tono:** cómo se trata al cliente (vos o usted), qué tan formal, si se usan emojis, qué largo tienen los mensajes.
- **Qué nunca dice el bot:** precios, stock, plazos que no puede cumplir. Esto ya está bloqueado por el sistema (el bot no puede decir montos ni "hay stock"), pero hay que revisar que la respuesta alternativa suene bien.
- **Cuándo pasa a una persona:** qué temas se derivan siempre (reclamos, pedidos grandes, clientes especiales) y qué mensaje recibe el cliente mientras espera.
- **Mensajes automáticos:** el aviso de presupuesto listo, el pedido de aclaración y el de retomar la conversación.
- Cargar el resultado en Configuración → Prompts y publicarlo. Queda guardada cada versión, así que se puede volver atrás.

**Está listo cuando:** el dueño lee 15 conversaciones de prueba y no cambiaría ninguna respuesta.

### Paso 4: Plantillas de WhatsApp (3 a 7 días, después de los Pasos 1 y 3)
WhatsApp no deja escribirle a un cliente que no habló en las últimas 24 horas, salvo con mensajes plantilla que Meta aprueba antes.
- Crear las 3 plantillas base desde Configuración → Templates, con el texto y la marca ya definidos.
- Esperar a que Meta las apruebe. Si rechaza alguna, corregirla y volver a enviarla.
- **Con varios números:** cada plantilla tiene que estar aprobada para todos los números. El sistema la marca como aprobada recién cuando lo está en todos.

**Está listo cuando:** las 3 plantillas figuran como aprobadas en todos los números.

### Paso 5: Agregar más números de WhatsApp (2 a 5 días por número)
El sistema ya admite varios números: cada conversación queda atada al número por el que escribió el cliente, y las respuestas y los presupuestos salen por ese mismo número.
- **Decidir para qué sirve cada número** (por ejemplo: ventas, sucursal, mayoristas) y ponerle un nombre corto, que es el que se ve en la bandeja de entrada.
- **Todos los números tienen que estar en la misma cuenta de YCloud.**
- Si un número ya se usa hoy en la app WhatsApp Business del celular, se puede conectar sin perder ese uso (modo "coexistencia"). Conviene probarlo primero con un número que no sea el principal.
- Cada número nuevo necesita: nombre "Coblactric" aprobado por Meta (Paso 1) y las plantillas aprobadas (Paso 4).

**Está listo cuando:** por cada número entra un mensaje, se responde desde la bandeja de entrada, y se ve claramente por qué número entró cada conversación.

### Paso 6: Equipo y permisos: solo Hernán es administrador (1 a 2 días)
- Crear un usuario para cada persona con su rol:
  - **Admin (solo Hernán):** el único que cambia la configuración: listas de precios y márgenes, frases y reglas del bot, plantillas, números de WhatsApp, herramientas de la IA y alta o baja de usuarios.
  - **Vendedor:** atiende chats, cotiza, ve costos y márgenes, y aprueba y envía presupuestos.
  - **Viewer:** solo mira; no ve costos ni márgenes ni aprueba.
- **Aprobar presupuestos:** lo pueden hacer todos los usuarios del equipo (Hernán y los vendedores). Así funciona hoy el sistema, no hay que cambiar nada. Quien necesite aprobar tiene que tener rol vendedor, no viewer.
- **Riesgo de un solo admin:** si Hernán pierde el acceso, nadie puede cambiar nada. Se recomienda tener una cuenta admin de respaldo guardada para emergencias (contraseña en un gestor de contraseñas o en sobre cerrado, usada solo en ese caso).
- Si el Cotizador web (Paso 7) reemplaza a la mesa de cotización, ya no hace falta instalar nada en la computadora de cada vendedor.

**Está listo cuando:** cada persona entra con su usuario y ve y cambia solo lo que le corresponde (probado entrando con un usuario de cada rol).

### Paso 7: Terminar y corregir el Cotizador (1 a 2 semanas)
El Cotizador del panel web permite cotizar sin instalar nada: se elige el pedido, la IA propone productos del stock con las opciones de cada marca, el vendedor decide y queda listo para aprobar.
- Terminar lo que está en construcción y publicarlo.
- Lista de correcciones: _(completar con lo que ya se detectó)_.
- Probarlo con 10 pedidos reales del último mes y comparar con lo que cotizó un vendedor: productos, cantidades, marcas y precio final.
- Decidir si queda como la forma principal de cotizar y la mesa en Claude Code queda solo para Hernán o para casos difíciles.

**Está listo cuando:** un vendedor cotiza 10 pedidos seguidos en el Cotizador sin ayuda y sin errores de precio.

### Paso 8: Mejorar la parte visual (1 semana, en paralelo con el Paso 7)
- Logo de Coblactric en el ingreso, en el menú y como ícono de la pestaña.
- Colores de la marca en botones, encabezados y estados.
- Ordenar las pantallas más usadas (bandeja de entrada, Cotizador, presupuestos) para que lo importante se vea primero.
- Revisar que se use bien en una notebook chica y, para la bandeja de entrada, en el celular.
- Hace falta: logo en buena calidad (idealmente en formato vectorial, SVG) y los colores oficiales.

**Está listo cuando:** el dueño lo ve y dice "esto es Coblactric".

### Paso 9: Revisión de pantallas y funciones con los usuarios (1 a 2 semanas)
Es el paso más importante. El sistema lo pensamos nosotros, pero lo van a usar ellos todos los días. Se hace **con el Cotizador y el diseño nuevos ya publicados**, para no revisar dos veces.

**Cómo hacerlo:**
1. **Sesión con cada usuario (1 hora, en persona o por videollamada).** Se le pide que haga tareas reales sin ayudarlo, y se anota dónde duda, se equivoca o se queja:
   - Responder un chat y pasar una conversación de la IA a una persona, y de vuelta a la IA.
   - Encontrar un pedido nuevo y cotizarlo en el Cotizador.
   - Revisar un presupuesto, corregirlo y aprobarlo.
   - Pedir cambios a un presupuesto.
   - Buscar un cliente, ver su historial y anotar cuándo hay que volver a llamarlo.
2. **Preguntas al final:** ¿Qué te sobra? ¿Qué te falta? ¿Qué hacés hoy que acá no podés hacer? ¿Qué te llevó más tiempo del que esperabas?
3. **Juntar todo en una sola lista** y clasificar cada punto en:
   - **Imprescindible:** sin esto no se puede salir a producción.
   - **Mejora:** se hace en las primeras semanas de uso.
   - **Para más adelante:** se guarda para una versión futura.
4. **Hacer los cambios imprescindibles** y repetir una sesión corta para confirmar que quedaron bien.

**Ya se sabe que son imprescindibles** (el plan anterior los daba por hechos, pero hoy no existen):
- **Un botón para apagar la IA en todas las conversaciones a la vez.** Hoy solo se puede apagar conversación por conversación. Es el plan B si la IA empieza a contestar mal o si hay un problema con WhatsApp o con la IA. Tiene que:
  - Estar a mano (arriba en la bandeja de entrada), con confirmación para no tocarlo sin querer.
  - Cortar la IA al instante en todas las conversaciones y en todos los números, incluidas las respuestas que ya estaban por salir.
  - Dejar que el equipo siga atendiendo a mano por la misma bandeja.
  - Mostrar bien visible que la IA está apagada, quién la apagó y cuándo.
  - Al volver a encenderla, que la IA no conteste de golpe los mensajes que llegaron mientras estuvo apagada; esos los atiende una persona.
  - Definir quién puede usarlo: se recomienda que lo pueda apagar cualquier usuario (para reaccionar rápido) y volver a encender solo Hernán.
- **Que la IA atienda solo en un horario.** Hoy atiende siempre; el horario cargado solo lo usa para informarlo al cliente.

**Está listo cuando:** los usuarios completan todas las tareas solos y la lista de imprescindibles está vacía.

### Paso 10: Revisión de seguridad (3 a 5 días, antes del Paso 11)
El sistema guarda costos, márgenes y datos de clientes. Antes de encenderlo:
- **Accesos a las cuentas de servicio** (Vercel, Supabase, YCloud, OpenRouter, el correo): que estén a nombre de Coblactric, con Hernán como dueño, verificación en dos pasos activada y nadie más con acceso que no lo necesite.
- **Claves y secretos:** cambiar todas las claves que se usaron durante el desarrollo y las pruebas.
- **Contraseñas del equipo:** largas y personales; nadie comparte usuario. Cuando alguien se va, se le da de baja el mismo día.
- **Verificación en dos pasos para Hernán** (el admin) dentro de la aplicación. Hoy no existe; es un cambio a evaluar.
- **Prueba de permisos:** entrar como viewer y como vendedor e intentar ver o cambiar lo que no les corresponde (costos, configuración, presupuestos ajenos).
- **Revisión automática de la base de datos** (Supabase tiene un chequeo de seguridad incluido) y corregir lo que marque.
- **Límite de gasto en la IA** (OpenRouter), para que un error no genere una factura enorme.
- **Copias de seguridad:** confirmar que se hacen y probar que se puede recuperar.
- **Datos personales de clientes:** quién puede verlos y cuánto tiempo se guardan (Argentina tiene la Ley 25.326 de protección de datos personales).

**Está listo cuando:** la lista está toda tildada y las pruebas de permisos no encontraron agujeros.

### Paso 11: Prueba completa con clientes de confianza (1 semana)
- Activar el envío real de mensajes.
- Pedirle a 3 a 5 clientes conocidos (o a gente del equipo con otros teléfonos) que escriban **a cada número**, como si fueran clientes: con texto, audios, fotos de listas y archivos PDF o Excel.
- Seguir todo el recorrido: el bot recibe el pedido → se cotiza → se aprueba → el cliente recibe el presupuesto → se hace el seguimiento.
- Probar también los casos difíciles: un cliente que escribe después de 24 horas, un cliente que pide hablar con una persona, un pedido confuso, un mensaje fuera de horario, apagar la IA con el botón general.

**Está listo cuando:** 10 pedidos seguidos recorren todo el circuito sin errores y sin que la IA diga precios por su cuenta.

### Paso 12: Bajar el costo de la IA: opciones más baratas que OpenRouter (medir en la semana 6, decidir antes del lanzamiento)
La IA se usa en varias partes: para entender y contestar a los clientes, para pasar audios a texto, para leer fotos de listas y archivos PDF, y en el Cotizador. Hoy todo pasa por OpenRouter, un intermediario que da acceso a muchos modelos de IA de distintas empresas. El sistema ya guarda cuánto costó cada uso de la IA, así que se puede decidir con números reales.

**1. Medir (durante la prueba del Paso 11):** cuánto cuesta en promedio una conversación, un audio, una foto de lista y una cotización, y cuánto se gastaría por mes con el volumen real de Coblactric.

**2. Opciones para bajar el costo**, de la más simple a la que más trabajo lleva:
- **Usar modelos más baratos donde alcanza (sin programar):** se cambia en Configuración → IA. Las tareas simples (entender qué pide el cliente, pasar audios a texto) pueden ir con modelos económicos, y el modelo más caro queda solo para responder y cotizar. Suele ser lo que más ahorra.
- **Gastar menos en cada mensaje:** mandarle a la IA menos historial de la conversación e instrucciones más cortas, y aprovechar los descuentos que dan algunos proveedores cuando se repiten siempre las mismas instrucciones (caché).
- **Un servicio aparte para pasar audios a texto:** hay servicios especializados que pueden salir más baratos que usar un modelo general.
- **Conectarse directo con la empresa del modelo** (por ejemplo Google, OpenAI o Anthropic) en vez de pasar por OpenRouter: se ahorra lo que cobra el intermediario, pero hay que programarlo y se pierden cosas que hoy da OpenRouter: cambiar de modelo desde la configuración, pasar solo a otro modelo si uno falla, leer PDFs y ver el costo de cada uso.
- **Otros intermediarios o modelos de código abierto** en proveedores económicos: comparar precio, velocidad y calidad.

**3. Cómo comparar:** no elegir solo por precio. Probar cada opción con las mismas 30 conversaciones de la prueba (incluidos audios, fotos de listas y PDF) y revisar que entienda bien el español de los clientes, que lea bien las listas, que respete las reglas y que conteste rápido. El sistema sigue bloqueando cualquier precio que la IA intente decir, use el modelo que use.

**4. Datos de los clientes:** elegir proveedores que no usen las conversaciones para entrenar sus modelos.

**Cuándo se hace:** cambiar de modelo dentro de OpenRouter se puede hacer antes del lanzamiento, porque no hay que programar. Cambiar de proveedor se hace después del lanzamiento, y solo si el ahorro lo justifica.

**Está listo cuando:** se conoce el gasto mensual estimado, se compararon 2 o 3 opciones con las mismas conversaciones y se eligió la más barata que mantiene la calidad.

### Paso 13: Conexión con el ERP de Coblactric (relevamiento en la semana 1; conexión después del lanzamiento)
El sistema está preparado para cambiar la fuente de stock y costos sin tocar el resto: hoy lee lo que se carga con el archivo, y después puede leer directo del ERP.
- **Relevamiento (semana 1, en paralelo):** qué ERP usa Coblactric, quién lo da de soporte, si permite conectarse desde afuera (API) o al menos exportar automáticamente. Qué datos se necesitan: productos, stock, costos, y más adelante clientes y presupuestos.
- **Mientras tanto:** carga del archivo exportado del ERP con la frecuencia que se acuerde (Paso 2).
- **Conexión:** se hace después del lanzamiento, para no frenarlo. Primero solo lectura (stock y costos al día); escribir en el ERP (por ejemplo, pasar un presupuesto aprobado a pedido) es una segunda etapa.
- La conexión con el ERP también entra en la revisión de seguridad: con un usuario de solo lectura y acceso solo a lo necesario.

**Está listo cuando:** el stock y el costo que ve el Cotizador coinciden con los del ERP sin que nadie cargue archivos.

### Paso 14: Lanzamiento gradual (2 a 4 semanas)
- **Semana 1:** la IA atiende solo en horario comercial, con un solo número, y siempre hay una persona mirando la bandeja de entrada.
- **Semanas 2 a 4:** se amplía de a poco a todo el horario, a los demás números y a todos los clientes.
- **Revisión semanal (30 minutos):** qué contestó mal la IA, qué cotizaciones hubo que corregir, cuánto se gastó en IA y qué reglas, equivalencias o frases conviene agregar. El sistema aprende de cada corrección que se aprueba.

**Está listo cuando:** pasaron 2 semanas sin problemas importantes y el equipo trabaja con el sistema sin pedir ayuda.

---

## Calendario aproximado

| Semana | Qué pasa |
|---|---|
| 1 | Marca Coblactric + datos reales + frases del bot + alta del equipo + relevamiento del ERP |
| 2 | Plantillas enviadas a Meta + números nuevos + Cotizador y diseño visual |
| 3 | Cotizador y diseño visual (terminar) + seguridad |
| 4–5 | Revisión con usuarios y cambios imprescindibles (botón para apagar la IA en todas las conversaciones y horario) |
| 6 | Prueba completa con clientes de confianza + medir el costo de la IA |
| 7 | Elegir los modelos de IA más baratos que mantienen la calidad + empieza el lanzamiento gradual |
| 8–10 | Lanzamiento gradual y ajustes |
| Después | Conexión con el ERP + cambiar de proveedor de IA si conviene |

**Total: unos 2 meses y medio** hasta tener el sistema funcionando del todo; la conexión con el ERP sigue después y depende de qué permita el ERP.

## Decisiones que tiene que tomar Coblactric
1. ¿Qué números de WhatsApp se conectan y para qué sirve cada uno?
2. ¿El Cotizador web reemplaza a la mesa de cotización para los vendedores?
3. ¿Qué ERP se usa y quién puede darnos acceso?
4. ¿Con qué frecuencia se actualiza stock y costo mientras no esté el ERP?
5. ¿Quién puede volver a encender la IA después de apagarla con el botón general?
6. ¿Cuánto se puede gastar por mes en IA? Con ese tope se elige el modelo y se configura el límite de gasto.

## Antes de encender, conviene tener resuelto
- **Plan pago de Vercel (Pro):** el plan gratis actual no permite uso comercial.
- **Plan pago de Supabase (a evaluar):** mejores copias de seguridad y soporte para un sistema que va a estar en producción.
- **Correo propio para el sistema** (por ejemplo Resend o Brevo), con remitente de Coblactric: hace falta para mandar invitaciones y para que la gente pueda recuperar su contraseña sin pedírsela al administrador.
- **Un responsable por día** que mire la bandeja de entrada y apruebe presupuestos (puede ser cualquier usuario del equipo).
- **Un plan B:** si algo falla, se apaga la IA con el botón general (Paso 9) y el equipo atiende a mano por la misma bandeja.
- **Riesgo de un solo admin:** si Hernán pierde el acceso, nadie puede cambiar nada. Tener una cuenta admin de respaldo guardada para emergencias (Paso 6).

## Para después (no frena el lanzamiento)
Presupuesto en PDF, métricas de cuántas cotizaciones acierta la IA, avisos de presupuestos por vencer, escribir en el ERP (pasar presupuestos aprobados a pedidos) y cotización automática antes de que el vendedor abra el pedido.
