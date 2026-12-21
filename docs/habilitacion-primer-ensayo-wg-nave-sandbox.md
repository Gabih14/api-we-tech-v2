# Habilitacion del primer ensayo WG PRUEBA + Nave sandbox

Fecha: 20/12/2026. Dictamen actual: **NO-GO para compra completa Full Stack**. Los componentes aislados estan probados, pero faltan conexiones de codigo ademas de confirmaciones externas. No alcanza con completar un `.env` ni con recibir la respuesta contractual para ejecutar todo el recorrido con el artefacto actual.

Este informe no activa nada. Las 425 pruebas aprobadas corresponden al [ensayo simulado](cobro-wg-prueba-conciliacion-simulada.md); no se repitieron ni se agregaron escenarios. No se modificaron codigo, frontend, perfiles, bases, infraestructura ni evidencias anteriores.

## 1. Componentes y conexiones que deben quedar disponibles

| Tramo | Estado comprobado / evidencia | Habilitacion necesaria, solo instancia de ensayo |
| --- | --- | --- |
| Contexto del comprador | `src/tienda/tienda.controller.ts:11`, `tienda-context.service.ts:131`, `tienda.guard.ts:13`: cookie firmada + Origin + CSRF | Mantener el mismo navegador/contexto para cotizar, confirmar y pagar; no usar token general ni propietario del body. |
| React V3 | `Web-WeTECH/src/services/wgQuote.ts:22` y `:31`; `src/App.tsx:21` y `:62`: pagina `/validacion-wg/presupuesto` solo en DEV | Ya puede consultar presupuesto y revalidar. No tiene reserva ni pago. Un build normal no publica esa pagina. |
| Cotizacion V3 backend | `src/erp/checkout-wg-v3/checkout-wg-v3.controller.ts:17` y `service.ts:52`: TTL 30 segundos, cotizaciones en memoria | Habilitar catalogo PRUEBA y datos auxiliares aprobados; misma instancia entre cotizacion y confirmacion. Reiniciar antes de confirmar obliga a cotizar otra vez. |
| Reserva y pedido V4 HTTP | `checkout-wg-http.module.ts:19`, `:40`, `checkout-wg-http.controller.ts:20`, `checkout-wg-http.service.ts:17` | Dos flags de ensayo + `ReservaWgHttp`; el mismo externalId enlaza intento, reserva y pedido. Disponible, no activado. |
| React V4 | No hay consumidor de `/checkout-wg/v1/intentos` en `Web-WeTECH/src`. `Checkout.tsx:623` sigue enviando a `/pedido` NG | Falta integrar un recorrido de ensayo separado: cliente, clave persistida, confirmacion V4, lectura del intento, recuperacion y expiracion. No cambiar el checkout NG para ensayar. |
| Preparacion Nave V5 | `checkout-wg-pago.service.ts:35`; `pago-wg.port.ts:15`: coordinador existente y proveedor deshabilitado | Falta implementar y registrar el proveedor sandbox de `PagoWgPort` con crear/consultar la misma preparacion. No reutilizar la compensacion NG ante timeout. |
| Entrega de enlace | `checkout-wg.types.ts:122`: PREPARADO solo guarda referencia. `checkout-wg-http.controller.ts` no contiene ruta de pago | Falta contrato interno y ruta autenticada por titularidad para entregar un enlace validado. Una referencia no es una URL; no introducir la URL en ese campo ni entregar respuestas crudas de Nave. |
| Receptor/verificador Nave | `nave-sandbox.module.ts:10`, `nave-sandbox.port.ts:29`, `nave-verificacion.service.ts:27`: sin registro en AppModule ni webhook publico | Conectar receptor separado del NG, autenticacion segun contrato y consulta servidor a servidor. Instalar `NaveSandboxPort` confirmado y transporte sandbox; hoy ambos cerrados. |
| Cliente de consulta Nave | `nave-consulta-cliente.ts:9`, `:42`: auth y GET reutilizados, transporte inyectado/deshabilitado | Falta transporte real, configuracion privada y mapeo contractual de solicitud/pago/comercio/POS/moneda. El lector existente no acredita esos vinculos. |
| Entrada durable V5 | `checkout-wg-financiero.service.ts:42`, `checkout-wg-pago.service.ts:35` | El verificador entrega exclusivamente pagos acreditados; ledger, intento/pedido y outbox se correlacionan antes del ACK. Reutilizar los servicios existentes, no otra bandeja. |
| Cobro WG | `cobro-financiero-wg-prueba.adapter.ts:15`; `checkout-wg-reserva.module.ts:37` instala el deshabilitado | Registrar el nuevo adaptador SOLO en la composicion sandbox despues de resolver contratos y controles temporales. Invocar `CheckoutWgFinancieroService.despachar(id)` por ID autorizado, sin activar el worker legado. No hay cron V5. |
| Conciliacion final | `conciliacion-cobro-wg.ts:26`; `checkout-wg-financiero.service.ts:280`, `:567` | Falta atribucion contractual y cierre durable de conciliacion. Hoy 200 puede completar la outbox de recepcion, pero `aplicadoConfirmado` siempre es false. No reabrirla para repetir el POST. |

**Verificacion Full Stack:** React llega a V3; backend HTTP llega a V4 y pedido local; V5 es una entrada interna aislada. No existe hoy el recorrido de navegador V3 -> V4 -> enlace sandbox -> webhook WG separado -> cobro -> factura conciliada. `Web-WeTECH/src/pages/PaymentCallback.tsx:380/408/430` consulta el pedido legado; no es la pantalla final WG ni demuestra un pago aprobado. Esta inspeccion es de codigo; no se levanto una instancia ni se probo un navegador contra proveedores reales.

Cambios locales minimos anteriores al ensayo: cliente/pantalla WG separados, rutas de pago con titularidad, adaptador de preparacion Nave, receptor/verificador separado, composicion de V5 y cobro de ensayo, atribucion/cierre de conciliacion y controles de parada. No se implementaron en este trabajo. La confirmacion contractual define sus campos; no se fijan rutas publicas nuevas en este informe.

## 2. Configuracion efectiva: nombres exactos y ambito

Los valores siguientes son un **perfil futuro de la instancia aislada**, no cambios solicitados en produccion. Hoy se mantienen los proveedores reales deshabilitados. No ejecutar `env`, `docker inspect .Config.Env`, `cat .env`, `set -x` ni volcar credenciales al historial o al informe.

| Variables reconocidas | Perfil futuro / condicion |
| --- | --- |
| `APP_ENV` | `test`. |
| `ERP_SOLO_LECTURA` | `true` en la instancia de ensayo. Conexion ERP auxiliar adicionalmente SELECT y aislada. |
| `WG_API_ACTIVA` | `false` siempre en este ensayo. `true` sigue abortando el arranque (`src/erp/erp.config.ts:38`). |
| `WG_DESPACHO_ACTIVO` | `false` siempre. Activa el worker legado, no el despachador V5. |
| `WG_PAUSA` | `true` como cierre adicional del worker legado; **no detiene V5**. |
| `WG_LECTURAS_ACTIVAS` | `true` solo tras autorizar lecturas reales y comprobar identidad de PRUEBA. |
| `WG_CATALOGO_MONEDA` | `PES`, codigo observado; no es una conversion monetaria. |
| `WG_CATALOGO_MAYORISTA_AUTORIZADO` | `false`; el primer ensayo sera minorista. No eludir Clerk/MayoristaGuard. |
| `CHECKOUT_WG_HTTP_ACTIVO` | `true` solo para el ensayo autorizado. Debe existir en el entorno del proceso antes de importar AppModule; no basta modificar un `.env` despues. Mientras no haya GO, `false`. |
| `CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS` | `true` exclusivamente al autorizar la unica reserva. Mientras no haya GO, `false`. Exige el anterior y ERP solo lectura. |
| `TIENDA_MANTENIMIENTO` | `false` durante el recorrido WG aislado, porque `CheckoutWgHttpService` lo exige. `true` cierra tambien la vista HTTP del intento; no impide por si solo llamadas internas de pago/cobro V5. Nunca cambiarlo en produccion para esta prueba. |
| `WG_API_URL` | Destino autorizado `https://192.168.10.50:8443` (el cliente normaliza `/api/servicio`). La URL no sustituye `/yo`. |
| `WG_API_TOKEN` | Llave exclusiva `tienda-prueba`, suministrada como secreto backend. No mostrar valor ni copiar el token de produccion. |
| `WG_CA_CERT` | Ruta dentro del contenedor al montaje aprobado de `ca-local.crt`; verificar su huella y permisos. No asumir que la ruta del host existe dentro del contenedor. |
| `WG_API_TIMEOUT_MS` | Perfil de ensayo 5000 ms; controlar tiempo TOTAL `/yo` + preconsulta + POST, inferior al lease V5 de 30 segundos. El codigo permite hasta 60000 por llamada: ese maximo no sirve para este recorrido sin control adicional. |
| `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME` | Conexion ERP auxiliar de prueba, SELECT, sin ruta ni credenciales productivas. No confundir con la base interna de la API WG. |
| `BACK_DB_HOST`, `BACK_DB_PORT`, `BACK_DB_USERNAME`, `BACK_DB_PASSWORD`, `BACK_DB_NAME` | MySQL aislado de ensayo con escritura limitada V4/V5; identidad/UUID versionados en la autorizacion. La migracion actual exige `we_tech_checkout_test` en el host identificado. |
| `TIENDA_CONTEXTO_SECRET` | Secreto nuevo de ensayo (32-512 caracteres admitidos), estable durante ensayo/recuperacion y diferente de tokens generales. No rotarlo durante un pago incierto. |
| `FRONTEND_URL`, `ALLOWED_ORIGINS`, `PORT` | Origen y puerto del laboratorio; comprobar CORS con credenciales y `Idempotency-Key`/CSRF. Nunca apuntar el frontend de prueba al API de produccion. |
| `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` | El AppModule actual los requiere al construir ClerkService, aun si el comprador es invitado. Proyecto de prueba autorizado; no convertirlos en autenticacion del webhook. |
| `NAVE_AUTH_URL`, `CLIENT_ID`, `CLIENT_SECRET`, `NAVE_AUDIENCE`, `NAVE_POS_ID`, `NAVE_PAYMENT_URL`, `CALLBACK_URL`, `NAVE_PAYMENT_CHECK_ALLOWED_HOSTS` | Nombres existentes en NG, perfil exclusivamente sandbox en otro proceso. Deben mapearse explicitamente al adaptador futuro: los componentes WG actuales NO los consumen automaticamente. URLs/valores pendientes del proveedor. |
| `PEDIDO_TRANSFER_APPROVAL_ENABLED`, `STOCK_RESERVA_RECONCILIATION_ENABLED` | `false` en la instancia de ensayo para servicios NG. El cron de expiracion no tiene un flag general equivalente: aislamiento real y ERP bloqueado siguen siendo obligatorios. No cambiar los cron de produccion. |
| `VITE_API_URL` | Solo frontend de ensayo, hacia su backend. No poner token WG ni credenciales Nave en Vite. `import.meta.env.DEV` controla la pagina V3 actual; no existe un flag Vite que complete V4/V5. |

Condicionales no necesarios con retiro: `GOOGLE_API_KEY` (Maps backend), `VITE_GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_MAP_ID` (mapa frontend). El modulo mail usa `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`: usar sumidero de prueba/egreso controlado si se carga, sin credenciales ni destinos reales. No hace falta emitir correos reales para demostrar el pago.

**Configuracion que no es una variable de entorno:** `PagoWgPort.habilitado`, `NaveSandboxPort.contratoConfirmado/comercioId/posId`, `ConfigConsultaNaveSandbox.sandboxConfirmado/authUrl/authOriginAutorizado/consultaOriginAutorizado/clientId/clientSecret/audience`, transporte y `CobroFinancieroWgPrueba(..., habilitado)`. Son DI/configuracion interna cerrada. No existe hoy un flag de V5 o Nave que complete esos bindings. `NAVE_WEBHOOK_TOKEN` no autentica el webhook NG publico por el solo hecho de estar configurado; no reutilizarlo como garantia para WG.

## 3. Entorno y dependencias previas

El MySQL conjunto de cuatro tablas ensayado no equivale al esquema completo requerido por AppModule. No reutilizarlo a ciegas como base de un Nest completo, ni recrear los descartables historicos. Preparar y autorizar la identidad de una instancia funcional aislada con sus dependencias reales, conservando los entornos y evidencias anteriores.

Requisitos de esquema: `pedido`, `checkout_wg_intento`, `checkout_wg_pago`, `erp_outbox` con los cambios E1-2C/D1, V4 (`20261212_create_checkout_wg_intento.sql`), V5 (`20261216_checkout_wg_pago.sql`) y pedido local (`20261218_checkout_wg_pedido_local.sql`) ya presentes y verificados. No reejecutar estas migraciones sobre tablas preparadas; los comentarios antiguos NO EJECUTADA no sustituyen la evidencia de cada entorno. La ultima cambia `pedido.total` a nullable y agrega `total_wg_centavos` y el enlace UNIQUE/FK; no es una migracion ajena al esquema compartido de pedido. TypeORM mantiene `synchronize:false` en ambas conexiones (`src/app.module.ts:91-124`). Ninguna migracion se autoriza aqui.

El perfil de la aplicacion necesita tambien las tablas auxiliares cargadas por sus modulos: V3 importa moneda, cupones, reglas de descuento, envio y atributos; `WgAtributosService` lee `stk_atributo_nodo` y `stk_atributo` para Marca/Material, incluso usando catalogo WG. Elegir PES, retiro y sin cupon reduce consultas funcionales, pero no elimina registros de entidades ni garantiza arranque con cuatro tablas. No extraer nuevos datos NG sin aprobacion.

Permisos minimos financieros actuales: SELECT/INSERT/UPDATE sobre las tablas de intento, pago y outbox; SELECT/INSERT sobre pedido para V4 y UPDATE sobre pedido requerido por el bloqueo financiero `FOR UPDATE`. Usar una cuenta de prueba con host exacto aprobado, sin DDL, DELETE ni privilegios globales. ERP auxiliar solo SELECT. Verificar mediante SHOW GRANTS privado; no ejecutar GRANT en esta tarea.

## 4. Contratos externos y operacion que bloquean

| Pendiente | Confirmacion concreta requerida | Operacion bloqueada |
| --- | --- | --- |
| Nave sandbox: identidad y endpoints | Auth, audience, comercio/POS, URLs de alta y consulta, dominios permitidos y medios/tarjetas ficticias | Autenticar, crear o consultar una intencion real sandbox. |
| Nave: idempotencia y consulta tras timeout | Identificador estable de preparacion y pago; como recuperar una alta sin respuesta sin crear otra; unidad/vigencia del enlace (no asumir `duration_time=3000`) | Primer enlace, recuperacion de `PAGO_INCIERTO`. |
| Nave: verificacion autoritativa | Campos comprobables de solicitud/pago, externalId, comercio/POS, moneda e importe capturado; capturas multiples/reversiones | Transformar la consulta en `PagoNaveCanonico` y acreditar en V5. No inventar estos como nombres del JSON remoto. |
| Nave: notificaciones | Autenticidad, registro de receptor separado, reintentos/orden/duplicados y respuesta ACK aceptada; limites temporales | Publicar el receptor WG. Si el aviso solo es pista, el contrato debe permitir recuperacion segura sin confiar en el body. |
| WG: idempotencia de cobro | Ambito/retencion de `operacion`, aceptacion de 64 hex, duplicado identico y contenido distinto; atomicidad de guardado | Habilitar primer POST `/cobro` y sus reintentos. |
| WG: lectura atribuible | Contrato que vincule operacion con cobro concreto, importe/moneda y pedido | Resolver timeout/5xx y confirmar aplicacion de nuestro dinero. GET pedido actual no alcanza. |
| WG: factura vigente y aplicacion | Identificacion/consulta documentada de factura vigente, reemplazos, nota de credito, CAE y enlace de ese cobro a factura | Declarar factura y pago conciliados al centavo. |
| WG: respuestas financieras | Ejemplos reales 200, 404/422 pago guardado, pagado sin stock y su regularizacion posterior | Cierre de recepcion/revision y procedimiento humano posterior. Senales ya confirmadas se conservan; no reinterpretarlas como rechazo de dinero. |
| WG: 429 y 503 | Confirmar no escritura cuando el reenvio esta permitido, diferencias cuota/auth y Retry-After | Reintentar automaticamente esos estados. Hasta confirmar, detener envios y consultar/revisar. 423 ya esta confirmado como sin guardado. |
| WG: formatos y permisos | Importe decimal textual en pesos/ARS, precision fiscal, tarjeta/fecha si se usa, permisos de la llave para pedido/cobro | Autorizar el cuerpo definitivo y credencial. PES del catalogo no autoriza conversion DOL ni cambio de centavos. |
| WG PRUEBA: renovacion 07:30 | Ventana, persistencia de operaciones del ensayo y canal de investigacion si la copia borra la referencia | Ensayar o recuperar cruzando la renovacion. No convertir un 404 posterior en segundo ALTA/COBRO. |

Las transferencias requieren ademas una fuente confiable de acreditacion e identificador bancario estable. No forman parte de la unica compra Nave de este procedimiento; quedan para autorizacion posterior, sin asimilar un adjunto o `transfer_payment` a dinero acreditado.

## 5. Procedimiento de una unica compra, despues del GO

**Precondicion ejecutable:** antes del GO, completar en una ficha privada las identidades de API/frontend/MySQL, imagen y SHA del artefacto, archivos de perfil y sus permisos, rutas reales del nuevo endpoint de pago/receptor WG, versiones del contrato Nave/WG, operador, ventana y canal de parada. Esas rutas hoy no existen: no se reemplazan por nombres inventados ni por `/pedido` NG. Si falta un campo de la ficha, no comenzar ni siquiera la reserva. Al cerrar las conexiones de codigo de la seccion 1, anexar los comandos exactos contra las rutas que realmente se implementen.

Secuencia de habilitacion en la instancia aislada: primero infraestructura/esquema/contexto y receptor durable verificable; despues lecturas WG; despues bindings Nave/financiero/cobro, manteniendo cerrada la admision de compras; al final permitir una sola sesion/SKU y la reserva. Preparar la recuperacion antes de mostrar un enlace. No habilitar `WG_API_ACTIVA` ni `WG_DESPACHO_ACTIVO`.

| Paso operativo | Accion concreta | Verificacion obligatoria antes del siguiente |
| --- | --- | --- |
| 0. Congelar ensayo | Un operador, un navegador, una solicitud de compra. Seleccionar un SKU real PES con disponibilidad confirmada, cantidad 1, retiro, sin cupon y comprador ficticio autorizado. Ningun identificador inventado. | Deshabilitar cualquier mecanismo de nuevos intentos paralelos de esa instancia; el control actual no limita globalmente a una compra. Otra sesion no puede iniciar ensayo. |
| 1. Identidad | GET WG `/api/servicio/yo` desde el backend con CA y llave privada; verificar `tienda-prueba`, origen y permisos. Verificar por canal Nave confirmado el perfil sandbox/comercio/POS. | HTTP valido, TLS verificado, permisos y sandbox inequivocos. No basta URL/puerto; no `-k`. No imprimir cuerpos completos/tokens. |
| 2. Contexto | En el origen de ensayo, `POST /tienda/contexto`; conservar cookie y CSRF mediante `consumerFetch`. | Mismo propietario durante todo el recorrido. No copiar cookie/CSRF a otro sitio ni mostrar sus valores. |
| 3. Cotizar | `POST /checkout-wg/v1/cotizaciones` con `SolicitudCotizacionWgV3`: version 1, SKU/cantidad, medio online, factura acordada, documento autorizado, entrega pickup. | Registrar cotizacionId, moneda, totalCentavos y vencimiento. Aceptacion humana del importe exacto, aunque el formato visual ordinario siga sin centavos. Si no puede comprender el importe que se cobrara, NO-GO monetario. |
| 4. Confirmar | Cliente WG separado llama `POST /checkout-wg/v1/intentos`, body version 2: cotizacionId + misma solicitud + cliente permitido; una `Idempotency-Key` de 16-128 caracteres persistida por el cliente antes de enviar. | Hacerlo dentro de los 30 s de la cotizacion y en la misma instancia. Si necesita revalidar, usar `/checkout-wg/v1/cotizaciones/revalidar`, aceptar la cotizacion devuelta y confirmar esa identidad. No enviar totales del browser. |
| 5. Reserva y pedido | GET `/checkout-wg/v1/intentos/:id` y GET remoto del mismo externalId, mediante lector autorizado. Revisar en back intento y pedido. | Reserva confirmada y con 15 minutos documentados por WG, vencimiento futuro y margen para pagar; `test-...` unico, pedidoId enlazado, `erp_camino=WG`, total_wg_centavos igual al intento y total legado NULL. Todavia no es un pago. |
| 6. Preparar Nave | Nueva ruta autenticada llama al coordinador `CheckoutWgPagoService.preparar(propietario,intentoId)`, proveedor sandbox. | Reserva vigente y pedido materializado antes de llamar; misma operacion de preparacion persistida. Si timeout: `conciliar` la misma operacion, no repetir alta Nave. Entregar solo enlace sandbox validado y su vencimiento. Ruta/DTO aun bloqueados. |
| 7. Pagar una vez | Abrir ese unico enlace; usar exclusivamente los medios/tarjetas ficticias entregados por Nave. No refrescar un submit ni abrir un segundo intento. | Conservar referencias de proveedor. El retorno del browser no aprueba nada; pantalla WG muestra pendiente/verificando hasta evidencia backend. |
| 8. Verificar y guardar | Receptor WG separado llama al verificador, consulta autoritativa y `registrarVerificado` V5. | Coinciden solicitud/pago/propietario, externalId, comercio/POS, moneda e importe exacto. COMMIT confirmado antes de ACK exitoso. Una discrepancia conserva fondos en REVISION; no se pierde ni se despacha como exacta. |
| 9. Cobrar en WG | Un operador/ejecutor restringido llama `CheckoutWgFinancieroService.despachar(registroId)` para ese registro, con el binding de PRUEBA aprobado. | Un solo ledger/outbox correlacionado; mismo externalId, operacion e importe textual entre reintentos. Guardar estado HTTP sanitizado y recibo durable. No activar el worker E1-2C para intentar ejecutar V5. |
| 10. Conciliar | Consultar pedido, operacion atribuible y factura vigente mediante el contrato confirmado; comparar importes exactos y conservar referencias. | Dinero Nave efectivamente capturado = evento V5 = cobro WG atribuible. Total factura igual al presupuesto acordado para esta compra; saldo coherente, sin otros cobros/NC inferidos. Identificacion y situacion fiscal conforme al documento acordado. Sin atribucion no se declara exito aunque saldo sea cero. |
| 11. Cerrar | Cerrar nuevas compras/reservas/enlaces del laboratorio, conservar recepcion y consultas necesarias. Registrar resultado y SHA-256 de evidencia sanitizada en directorio nuevo. | Un intento, una reserva, un pedido, una preparacion, un pago, un ledger/outbox y un cobro aplicados segun contrato. Si alguno no es demostrable, ensayo pendiente/revision, no aprobado. |

El recibo local `COMPLETADA` tras 200 identifica recepcion del POST; no cumple por si solo el paso 10. El `pedido.estado` no debe aprobarse por saldo cero. No se manipula SQL ni se cambia outbox para forzar un resultado esperado.

Para inspeccion posterior de solo lectura, contra la base de ensayo ya identificada y con IDs obtenidos (no produccion):

```sql
SELECT DATABASE(), @@hostname, @@server_uuid, VERSION();
SELECT id, estado, external_id, pedido_id, total_centavos
FROM checkout_wg_intento WHERE id = '<intentoId observado>';
SELECT id, erp_camino, total, total_wg_centavos, external_id, estado
FROM pedido WHERE id = <pedidoId observado>;
SELECT id, intento_id, pedido_id, outbox_id, external_id,
       importe_centavos, estado, recibido_wg, ultimo_http, ultimo_motivo
FROM checkout_wg_pago WHERE intento_id = '<intentoId observado>';
SELECT id, tipo, accion, estado, intentos, ultimo_http, ultimo_motivo,
       proximo_intento, vence_lease
FROM erp_outbox WHERE id = <outboxId observado>;
```

Son plantillas con parametros, no comandos para ejecutar sin completar y revalidar identidad. No seleccionar `evidencia`, `payload`, clientes, cookies ni tokens. Las referencias comerciales se conservan privadas; compartir solo resumen sanitizado y huellas. No guardar enlaces de pago, HAR completo o cuerpos de webhook en el informe.

## 6. Detencion y resultados inciertos

**No hay hoy un unico interruptor que detenga todos los caminos V5.** La implementacion final debe permitir cerrar admision de cotizaciones/confirmaciones, preparacion/enlaces y POST cobro, conservando receptor, persistencia y consultas. Este control operativo es requisito GO; no se presupone un flag inexistente.

Ante cualquier discordancia de identidad, importe, 401/403, persistencia no confirmada, vencimiento, timeout o respuesta no comprendida: cerrar inmediatamente nuevos envios en el ejecutor del ensayo y no crear otra compra. No detener MySQL ni matar la instancia que aun debe recibir una notificacion. El operador asume seguimiento hasta que no queden operaciones inciertas.

| Situacion al detener | Recuperacion permitida |
| --- | --- |
| Antes de reserva | Cerrar sesion de ensayo. No crear nueva cotizacion/intento automaticamente. |
| Reserva/ALTA incierta | Misma cookie/propietario, `POST /checkout-wg/v1/intentos/:id/conciliar-reserva` para GET remoto con el externalId persistido. No nuevo ALTA. Si se activo mantenimiento, esta ruta tambien se bloquea: usar lector interno autorizado o reabrir exclusivamente la recuperacion bajo control. |
| Reserva confirmada sin enlace | No preparar pago. Dejar vencer automaticamente segun WG; no inventar liberacion/cancelacion ni borrar intento. |
| Alta/enlace Nave incierto | Conservar operacionPreparacion; coordinador `conciliar` y consulta del proveedor, nunca segundo enlace. Cerrar UI no revoca un enlace ya emitido. Confirmar caducidad por Nave; no asumir que vencer WG impide un pago tardio. |
| Notificacion/consulta Nave incierta | Conservar journal y referencias; `CheckoutWgNaveVerificacionService.reconciliar(propietario,intentoId,pagoId)` cuando exista observacion persistida. Si no llego aviso, recuperar por la preparacion/consulta contractual pendiente: hoy ese tramo no esta resuelto. Sin verificacion no insertar un pago como aprobado. |
| Pago verificado con ACK COMMIT perdido | Reprocesar la misma identidad, no registrar otra operacion. V5 deduplica; conservar la recepcion de avisos. Sin ACK durable no devolver exito por conveniencia; codigo/tiempo de respuesta segun contrato Nave. |
| POST cobro timeout/5xx, caida durante HTTP o lease vencido | Esperar lease/planificacion y consultar la operacion original. Nunca segundo POST para "asegurar" el cobro. GET sin atribucion -> revision humana, no suponer perdida. |
| 423 | Pendiente, nada guardado segun contrato; reintento con mismo cuerpo/operacion solo despues de autorizacion/reapertura. |
| 404/422 pago guardado | Dinero guardado para revision; solo consultar/regularizar. No reenviar. |
| pagadoSinStock | Fondos recibidos, revision; no nueva reserva, factura ni aprobacion automatica. No emitir devolucion por inferencia. |
| 429/503 con duda de guardado | No permitir el reenvio heredado hasta confirmar contrato. Conservar pendiente, consultar y seguir Retry-After cuando este disponible. |
| Renovacion WG PRUEBA / 404 posterior | Suspender; investigar con WG y con Nave sobre referencias originales. La perdida de la copia no prueba inexistencia del pago. |

`TIENDA_MANTENIMIENTO=true` bloquea compras HTTP V4 pero tambien su vista; no pausa por si solo `CheckoutWgPagoService` ni `CheckoutWgFinancieroService`. `WG_PAUSA=true` afecta al worker legado y tampoco resuelve esta parada. El puerto de cobro actual deshabilitado cierra tanto envio como consulta: para recuperacion sin escritura se necesita lector independiente autorizado. No reenviar `despachar` una fila REVISION ni editar su accion/estado por SQL.

## 7. Reversion sin perder dinero ni evidencias

1. Cerrar SOLO la admision/escrituras externas de la instancia de ensayo, sin cambiar frontend, backend, flags ni cron NG productivos. Esperar o identificar cada HTTP en vuelo y su lease; nunca asumir que interrumpir la conexion deshizo el POST.
2. Mantener un componente verificador/receptor compatible con el esquema actual y su conectividad sandbox mientras puedan llegar pagos. Si debe reemplazarse codigo, preparar primero una instancia de recuperacion identificada con la misma base/contexto y contrato; no dejar dos despachadores ni dos cron NG. Hacer handover sin perder entrega de avisos.
3. Conservar imagen y hash del ultimo artefacto de ensayo, perfil privado, secreto de contexto estable, CA, referencias de proveedor y permisos necesarios para consultar. No cambiar el callback NG ni redirigir avisos WG al webhook NG como fallback.
4. No hacer down-migrations, truncar tablas, borrar pedidos, limpiar journal/outbox, remover volumen o restaurar una copia anterior del back. Conservar `checkout_wg_pago`, `checkout_wg_intento`, `pedido` y `erp_outbox`, claves y recibos de COMMIT. Guardar nueva evidencia sanitizada con hash sin sobrescribir los ensayos previos.
5. Un rollback a una version que no conoce WG puede servir NG en produccion, que sigue intacto, pero no puede reemplazar al recuperador de pagos sandbox pendientes. En el laboratorio conservar el esquema aditivo y un lector compatible; no arrancar codigo incompatible con pedidos WG de total legado NULL para operarlos como NG.
6. Conciliar todas las referencias abiertas con fuente Nave autoritativa y WG. Si no se puede atribuir la aplicacion, mantener REVISION y seguimiento humano. No devolver ni volver a cobrar automaticamente. Solo cerrar infraestructura tras confirmacion de que no quedan enlaces pagables/notificaciones o pagos pendientes y aprobacion del responsable.

## 8. GO / NO-GO

**GO exige todos los puntos siguientes, con evidencia y responsable:**

- [ ] Contratos Nave y WG de la seccion 4 recibidos, versionados y mapeados; idempotencia y consulta atribuible sin campos supuestos.
- [ ] Recorrido React V3/V4/V5 separado de NG realmente conectado; rutas de preparacion/consulta y retorno implementadas con titularidad y CSRF. No usar `POST /pedido` ni PaymentCallback legado para WG.
- [ ] Receptor WG separado, autenticacion/verificacion financiera y ACK despues de COMMIT; recuperacion tambien si no llega el webhook.
- [ ] Enlace sandbox validado, vigencia documentada y reserva WG de 15 minutos; ninguna preparacion sin reserva vigente. Importe exacto visible/aceptado en el ensayo sin cambiar el formato general de la tienda.
- [ ] Composicion de DI verificada; flags anteriores cerrados en produccion y worker legado cerrado tambien en ensayo. Ninguna activacion mediante nombre de variable inexistente.
- [ ] Presupuesto temporal completo menor al lease de 30 s, propagacion de Retry-After hacia V5 y politica de 429/503 confirmada antes de permitir reenvios. Hoy el puerto transporta solo estado/cuerpo y pierde ese metadato del cliente.
- [ ] Instancia y MySQL funcionales aislados, version/UUID/puertos/red/permisos/esquema comprobados; sin credenciales productivas, escritura ERP ni cron conectado a datos NG reales. Sin migraciones pendientes de aplicar sin autorizacion.
- [ ] Credencial WG identificada por `/yo`, perfil Nave sandbox por evidencia oficial, claves/CA solo backend y egreso restringido. Logs nuevos sin cuerpos/tokens/PII, especialmente receptor WG sin `req.tienda`.
- [ ] Ficha del ensayo completa con imagen/SHA, rutas reales, operador, comprador/SKU autorizados, una sola compra y ventana sin renovacion PRUEBA.
- [ ] Parada que conserva receptor/consultas, recuperador compatible y evidencia sellada preparados antes de emitir enlace; cierre durable de conciliacion implementado sin inferir aplicacion por saldo.
- [ ] Autorizacion explicita para esa reserva, enlace/pago sandbox, POST cobro y posteriores consultas. Este informe no es esa autorizacion.

**NO-GO inmediato:** falta cualquiera de los anteriores; identidad cambiante; dependencia productiva; importe distinto; resultado incierto sin consulta segura; necesidad de reenviar a ciegas; ausencia de receptor durable o de atribucion cobro/factura.

Proximo paso minimo: obtener el contrato que permite crear/recuperar/verificar Nave y atribuir el cobro WG; despues autorizar las conexiones de codigo estrictamente listadas en la seccion 1 y completar la ficha con sus rutas reales. Recien entonces este recorrido puede pasar de procedimiento condicionado a ejecucion autorizada. No se realizaron pruebas nuevas, conexiones externas, pagos, commits, push, despliegues ni migraciones en la preparacion de este informe.
