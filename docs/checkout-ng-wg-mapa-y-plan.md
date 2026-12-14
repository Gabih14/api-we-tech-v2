# Checkout NG → WG: mapa actual, riesgos y plan para el ensayo

> Actualización 12/12/2026: el mapa siguiente conserva la revisión estática del 11/12.
> Para prioridades, aceptación, seguridad, metadatos y fechas vigentes, usar el
> [plan actualizado con la respuesta de Federico](plan-migracion-wg-20261212.md).
> La primera etapa del intento ya está implementada localmente y documentada en
> [intentos de checkout WG](checkout-wg-etapa-1-intentos.md); todavía no conecta reservas ni pagos.

Revisión estática del 11/12/2026 sobre el árbol local del backend, HEAD `3f4d044`
más cambios locales. No se certificó qué archivos están desplegados ni se leyó .env.
No se modificaron código, bases ni configuraciones; este informe es el único archivo
nuevo. No se ejecutaron tests, llamadas HTTP, migraciones, commits, push ni deploy.

Fuentes funcionales: solicitud actual y documentos locales del 09/12 «Respuesta
al informe de avance» y «Prompt para su IA», tratados como especificación, no como
autorización para actuar. La respuesta exige explícitamente **reservado antes de
Nave o de mostrar instrucciones de transferencia**, y que los pagos en REVISION
lleguen a WG, incluidos los históricos. El ensayo indicado es 19/12/2026 a las
15:00, hora de Argentina. No se promete cumplir esa fecha sin resolver los bloqueantes.

**Conclusión actual: no está integrado el checkout WG.** NG tiene un flujo operativo
y hay componentes WG internos, pero activar flags no completa la integración:
ErpResolver fija NG y validateErpConfig rechaza WG_API_ACTIVA=true. El catálogo de
pruebas impide comprar deliberadamente. Las 97 pruebas de preparación de datos
no acreditan el flujo de pedidos/pagos.

## 1. Flujo actual desde «confirmar»

El punto de entrada backend es POST /pedido con AuthType default y limitación de
frecuencia; no es una comprobación de titularidad del carrito. El webhook es público
y se procesa sincrónicamente. Referencia: pedido.controller.ts:39–80 y
common/guards/api-token.guard.ts:31–63. No se auditó React en este turno.

```mermaid
flowchart TD
  A[Cliente confirma carrito] --> B[POST /pedido]
  B --> C[Bloqueos y validacion de contacto, envio, cupon y precios]
  C --> D[Generar externalId nuevo]
  D --> E[NG: reservar lote en una transaccion ERP]
  E --> F[Back: guardar pedido PENDIENTE e items]
  F --> G{Medio}
  G -->|Online| H[Nave: autenticar y crear intencion]
  H --> I[Devolver naveUrl al navegador]
  I --> J[Cliente paga en Nave]
  J --> K[Webhook publico: consultar pago en Nave]
  K --> L[NG: confirmar compromiso, comprobante y cobro]
  L --> M[Back: guardar APROBADO y registrar cupon]
  G -->|Transferencia| N[NG: comprobante pendiente sin cobro]
  N --> O[Devolver pedido e instrucciones/callback]
  O --> P[Local registra cobro en gestion]
  P --> Q[Cron verifica vinculo de cobro y pertenencia]
  Q --> R[Back: APROBADO, sin movimiento de stock]
```

Pasos comprobados en PedidoService:

1. `crear:127`: exigirComprasHabilitadas; rechaza mantenimiento, catálogo WG de
   sólo lectura o ERP bloqueado. Resolver camino NG, contacto existente, datos
   completos, envío y cupón. No acepta directamente el total como autoridad.
2. `201–410`: lee cada SKU y precios NG, identidad Marca/Material, calcula
   descuentos, combos de transferencia, envío e IVA; valida diferencias recibidas.
   El peso de envío se deriva de descripción en este flujo, no de la proyección
   de Peso Neto utilizada por catálogo. Cantidades finitas >=1, sin exigir entero.
3. `415–428`: genera UUID sin guiones y reserva todos los renglones antes de guardar
   el pedido. Cada reenvío de POST vuelve a generar otro externalId.
4. `451–517`: crea cabecera/productos en back con erp_camino=NG, PENDIENTE y
   stock_reserva_id. Puede actualizar contacto ERP antes del save de back. Si falla,
   intenta liberar reserva; la compensación puede fallar y no revierte el contacto.
5. `520–585`: transferencia crea comprobante sin cobro y devuelve callback (en esta
   rama está fijado a shop.wetech.ar). No hay una reserva WG en esta etapa.
6. `588–639`: online crea intención Nave después de guardar el pedido. Ante cualquier
   error de esa etapa intenta liberar y marca CANCELADO, sin distinguir un rechazo
   confirmado de una respuesta perdida tras crear la intención en Nave.

No hay una transacción distribuida entre la conexión ERP, back y Nave. La reserva
es atómica dentro del ERP; la operación comercial completa no lo es.

## 2. Stock: qué cambia y cuándo

Referencia: [StkExistenciaService](../src/stk-existencia/stk-existencia.service.ts).

| Momento | Disponible almacenado cantidad | Comprometido | Protección |
|---|---|---|---|
| Reserva, ambas formas de pago | Resta cantidad pedida | Suma cantidad pedida | reservarStockLote:324; transacción, bloqueos de filas, cantidades planificadas y validación de lote |
| Nave aprobado | No vuelve a restar | Resta compromiso | confirmarStockLote:514; reserva CONFIRMADA y retorno idempotente por reservaId |
| Transferencia aprobada | No modifica | No modifica | aprobarTransferencia:1896–1929; corresponde a gestión |
| Cancelar reserva no confirmada | Repone cantidad | Resta compromiso | liberarStockLote:788; transacción, reserva LIBERADA no se libera dos veces |
| Error posterior a confirmar Nave | No modifica | Repone compromiso | restaurarStockConfirmadoLote:689; compensación separada |

No hay una reserva al agregar al carrito en este backend: ocurre al crear pedido.
Los SKU que empiezan con ENV se tratan como virtuales, sin reservar existencias.
Elige un depósito con cantidad suficiente; no fracciona una línea entre depósitos.
La PK/UNIQUE de stock_reserva.external_id y sus estados dan trazabilidad.

No encontré un descuento normal de stock sin validar disponibilidad en el lote.
No corresponde afirmar que el flujo normal produzca stock negativo. Los riesgos
son las compensaciones/carreras y terceros que escriban fuera de este protocolo;
deben probarse antes de afirmar integridad de extremo a extremo.

La conciliación de reservas huérfanas (`889`) puede liberar o confirmar reservas
según estado de back; **omite transferencias aprobadas**, respetando AGENTS.md.
Escrituras bloqueadas detienen cron NG. No usar esa conciliación para reservas WG.

## 3. Nave actual

`generarIntencionDePago:696`: autentica por POST al proveedor, luego POST de pago
con external_payment_id=externalId, total ARS expresado con toFixed(2), productos,
comprador y callback. Envía `duration_time:3000`; **no se confirmó su unidad ni su
semántica contractual con Nave**. No vincula esa duración con reservaVence.
La entidad Pedido no conserva una intención/URL de Nave como registro recuperable.
No encontré una cancelación de intención Nave en los flujos analizados.

`procesarNotificacionDeNave:928`:

- Valida HTTPS y hostname de payment_check_url, obtiene token y busca pedido local.
- Con corte/ERP bloqueado y pedido NG o ausente, verifica Nave y guarda pago aprobado
  como REVISION en back; no escribe ERP. Rama con timeout, sin redirects y validación
  estricta de estado (`conservarPagoDuranteCorte:1288`).
- En operación normal, pedido ausente produce 404. Transferencias se excluyen de
  este webhook. NG con estado fuera de PENDIENTE/CANCELADO se ignora como procesado.
- Consulta GET a Nave. **NG no exige resp.ok ni valida external_payment_id,
  importe y moneda contra el pedido antes de aprobar**. El mapper NG verifica
  APPROVED y medio/tarjeta, no la identidad económica completa.
- APPROVED NG: si estaba CANCELADO reintenta reservar; confirma compromiso,
  crea/reutiliza comprobante y registra cobro. Si una etapa falla intenta compensar
  compromiso; al final guarda APROBADO en back y registra uso de cupón.
- REJECTED/CANCELLED/REFUNDED, si el pedido aún admite procesarse: libera y elimina
  comprobante asociado. Un pedido NG ya APROBADO salió antes de ese switch: no hay
  conciliación automática posterior del reembolso de un pedido aprobado.
- Rama WG: no escribe tablas NG; pagos APPROVED se mapean a outbox. El mapper
  comprueba identidad, operación, monto y tarjeta; evidencia insuficiente va a revisión.
  Estados no APPROVED no tienen todavía una transición WG integrada completa.

No se valida firma del webhook en este controlador. Que Nave firme o reintente,
sus plazos, su idempotencia al crear intención y sus APIs de consulta/cancelación
de intención requieren documentación/prueba de sandbox; no se deducen del comentario
«el webhook será reintentado». Hay throttle, no una firma ni una inbox durable NG.

## 4. Transferencia actual y comprobantes

Al crear: reserva NG, guarda PENDIENTE, genera comprobante comercial sin cobro y
envía instrucciones. Comprobante comercial y comprobante bancario adjunto son cosas
distintas. No encontré ruta de pedido para subir el archivo bancario ni transporte
WG de `/comprobante`; tampoco persistencia del estado pagoAVerificar para la UI.

El cron `scheduledTransferApproval:148` busca sólo NG. Si existe cobro de un
comprobante que pertenece al pedido, llama aprobarTransferencia con lock del pedido
en back y protección adicional en memoria. Actualiza estado y cupón; no toca stock.
El cobro original lo registra el local. `aprobarManual:1726` sólo marca
APROBADO_MANUAL: **no equivale a verificar o crear un cobro**.

El control de cobro actual valida cliente/total/referencia/fecha del comprobante,
pero `tieneCobroFactura:202` sólo comprueba existencia de vínculo: no suma importes
pagados para exigir saldo total. El riesgo de cobro parcial se detalla abajo.

Vencimientos NG (`PedidoExpirationService:34`): por defecto 30 minutos hábiles
online y 2880 minutos hábiles transferencia, con configuración de horario y cron.
No son los 15/20 minutos corridos de WG. Antes de expirar transferencia verifica
cobro; si está vinculado a otra factura reutilizada marca REQUIERE_ATENCION.
Las rutas NG de cancelación/recuperación no ejecutan liberar/cancelar WG.

## 5. Escrituras del flujo analizado, por conexión

Alcance: checkout, webhook, compensaciones, vencimiento y aprobación relacionados.
No es un inventario nuevo de todos los CRUD administrativos del sistema.

| Conexión / tablas | Operación y disparador |
|---|---|
| ERP: stk_existencia | UPDATE de cantidad/comprometido al reservar, liberar, confirmar o compensar |
| ERP: stock_reserva | INSERT/UPDATE de reserva/estado; external_id único |
| ERP: stock_reserva_item | DELETE/INSERT al crear/reactivar detalle de reserva |
| ERP: stock_reserva_evento | INSERT de trazabilidad |
| ERP: vta_cliente | UPDATE de contacto elegido; INSERT/UPDATE al generar comprobante, preservando nombre y condición fiscal existentes según opciones |
| ERP: vta_comprobante, vta_comprobante_item | INSERT de venta/detalle; UPDATE de cobrado/fecha; DELETE en cancelación o limpieza de comprobante incompleto |
| ERP: cnt_asiento, cnt_movimiento, vta_comprobante_asiento | INSERT de asiento, movimientos y vínculo; DELETE de vínculos/asientos al cancelar cuando no se detecta uso externo; la entidad declara CASCADE de movimientos, efecto real depende del esquema |
| ERP: vta_cobro, vta_cobro_modo, vta_cobro_factura | INSERT al cobrar; DELETE en limpieza/cancelación; no confundir vta_cobro_modo con el nombre del módulo vta-cobro-medio |
| ERP: wetech_pedidos_web_acciones_log | INSERT por alta, cobro, borrado u omisión de borrado; su fallo puede hacer fallar la etapa que lo espera |
| Back: pedido/pedido_item | INSERT y UPDATE de cabecera, productos, referencias y estado |
| Back: cupon_uso | INSERT al aprobar; búsqueda previa de mismo cupón/pedido, sin UNIQUE declarado en la entidad |
| Back: cliente_direccion_link | save del enlace/pin; no es escritura vta_cliente ni ERP |
| Back: erp_outbox | ALTA/COBRO internos WG y evidencia REVISION; no la usa el alta normal del checkout NG |

Referencias: ng-erp.adapter.ts:92–211; vta-comprobante.service.ts:72,277,490,560;
vta-comprobante-item.service.ts:21; cobros.service.ts:46–197;
vta_comprobante_asiento.service.ts:49,185,226; vta_cliente.service.ts:30,323,404;
pedido.service.ts:671,2059. dm_espera no aparece en este flujo de creación de pedido.

Las operaciones ERP aquí referidas usan la conexión por defecto y back la conexión
nombrada. Algunos Entity conservan schema='wetech', pero el driver mysql local
buildTableName ignora schema y usa database: no se tomó ese decorador como prueba
de escritura en otro esquema. Configuración efectiva desplegada no inspeccionada.

## 6. Idempotencia existente y límites

| Nivel | Existe | Límite |
|---|---|---|
| HTTP checkout | ExternalId nuevo por POST | No hay clave de intento estable aportada por cliente ni replay del resultado; doble confirmación puede crear dos pedidos |
| Reserva NG | external_id UNIQUE, estados y locks; lote transaccional | Mismo externalId protege reserva, no dos UUID nuevos de dos POST |
| Webhook NG | Filtro por estado del pedido | Lectura sin lock/CAS del pedido durante todo el procesamiento; dos avisos pueden entrar como PENDIENTE |
| Comprobante NG | Busca referencia al externalId | No hay UNIQUE de esa referencia en la entidad ni transacción única de cabecera/detalle/asiento; numeración se calcula leyendo último número |
| Cobro NG | Rechaza si ya hay vínculo; numeración MAX FOR UPDATE | No identifica duraderamente la operación Nave como UNIQUE; el vínculo no es único sólo por factura y el reintento devuelve error, no replay económico confirmado |
| Transferencia NG | Lock en back y Set local; ya APROBADO devuelve existente | No reemplaza prueba de importe pagado ni transacción distribuida con gestión |
| Cupón | Busca mismo cupón/pedido antes de insertar | Check+insert sin UNIQUE del par en la entidad; uso se intenta después de aprobar y su error sólo se registra |
| WG outbox | Pedido+ALTA atómicos en back, clave/hash, UNIQUE clave/clave_pago, dependencias, leases/CAS | Entrada interna sin checkout; la idempotencia remota documentada requiere prueba WG |
| Pagos sin identidad | Conserva observación REVISION sin aprobar | Sin referencia/operación estable usa UUID: no afirmar deduplicación económica |

Código outbox: service.ts:48,82,159,249,369,419,498; entity.ts:45;
worker.ts:24–210. Persistir un ALTA no equivale a reservar stock: la evidencia
debe ser respuesta WG correspondiente al externalId, reservado y con vigencia.

## 7. Preparación WG y diferencias con Federico

| Componente | Estado local comprobado |
|---|---|
| Cliente HTTP | GET/POST alta y cobro, CA/TLS, timeout, sin redirects, token sólo servidor |
| Mapper alta | origen tienda, externalId, reservar=true, pago pendiente, NAVE/TRANSFERENCIA, X/A/B, envío, cliente CUIT/DNI y subtotales; no conectado a DTO de checkout |
| Catálogo WG | Lecturas de prueba separadas; leerItemCheckout WG existe, pero el checkout sigue usando NG y guard impide comprar con lecturas WG |
| Outbox | ALTA/COBRO persistentes, consulta antes de reenvío ambiguo, backoff, 429/503, conflictos y revisión; worker cada 5 segundos, condicionado por despacho/pausa/mantenimiento |
| Checkout WG | No implementado: resolver NG y rechazo de flag; no coordinación reserva→Nave/instrucciones |
| TTL | Mapper conserva reservaVence/reservaMinutos, pero no se persisten ni muestran como contrato de checkout; sin inicio Nave condicionado al reloj |
| DTO cliente/fiscal | DTO público actual no modela condición IVA, documento CUIT/DNI explícito ni tarjeta previa. Contrato interno tiene parte de esos datos |
| Liberar/cancelar/comprobante bancario | Sin despacho HTTP de estas operaciones; outbox.tipo sólo ALTA/COBRO (varchar 5); D2.1 es preparación, no ejecución |
| Sincronización | Contratos D2.1; persistencia de proyección local dormida, no registrada en AppModule ni conectada al worker/checkout |
| Pagos en REVISION | Se guardan; worker no reclama REVISION ni camino NG. No llegan automáticamente a WG como exige la respuesta del 09/12 |
| Históricos | erp_camino se preserva; ruta pública histórica bloqueada por seguridad. WgErpAdapter también bloquea cobrar un histórico antes del POST: requiere separar ese aviso permitido de liberar/cancelar prohibidos |

Diferencias funcionales que bloquean aceptación:

- Federico exige reservado antes de cobrar **y antes de mostrar cómo transferir**;
  no basta pedido local guardado/ALTA encolada. Worker actualmente acepta ALTA
  facturado/entregado como completada: esos estados tampoco autorizan iniciar otro pago.
- Reserva WG de 15/20 minutos, sin reinicio por reload/repetición, frente al TTL NG.
- Archivo bancario válido → pagoAVerificar, nunca APROBADO por subirlo; falta flujo.
- Pago tardío debe avisarse a WG aunque termine pagadoSinStock/pagoNoCubre; conservarlo
  sólo en REVISION local incumple el requisito. 404 pagoGuardado es recepción, no cobro aplicado.
- Saldo cero o factura/cobro presentes no identifican nuestra operación; worker
  conserva ciertas consultas ambiguas en revisión, pero su confirmación tras POST
  aún usa heurística de saldo/factura/cobro, sin correlación remota explícita de operación.
- El nuevo camino no debe actualizar clientes ni stock NG, ni disparar limpieza
  contable NG. Mantener NG histórico y prohibir liberar/cancelar caminoViejo.
- La respuesta del 09/12 prohíbe vuelta selectiva NG por pedido. Un error WG no
  autoriza fallback: el dueño decide una vuelta global para pedidos nuevos.

## 8. Riesgos priorizados

«Comprobado» significa carencia/orden observado en código; no se ejecutó un daño.
Las consecuencias requieren las condiciones indicadas, no son incidentes constatados.

| Prioridad | Evidencia / problema | Impacto y corrección mínima propuesta |
|---|---|---|
| CRÍTICO R1 | NG: webhook público, verificación sin correspondencia económica completa; pedido.service.ts:934,994,1031,1051; nave-payment.mapper.ts:7; cobros.service.ts:83–180 | Puede aprobar/imputar el total de un pedido con evidencia de otro pago o de otro importe. Unificar validación HTTP/estado/identidad/ARS/importe y operación única antes de cualquier efecto |
| ALTO R2 | Cada POST genera otro UUID; pedido.service.ts:415,696; sin registro de intención Nave recuperable | Doble pedido y dos enlaces válidos ante doble clic o respuesta perdida. Clave de intento estable, huella de carrito, replay y persistencia de intención |
| ALTO R3 | ERP reserva antes de back; contacto y comprobantes en transacciones distintas; pedido.service.ts:416,488,524,1270 | Crash deja reserva/pago/factura sin cierre local. Para WG: pedido+ALTA atómicos, operación financiera durable y recuperación por externalId; no prometer atomicidad entre dos MySQL |
| ALTO R4 | Cobro puede persistir antes de save APROBADO; reintento cobraFactura rechaza vínculo existente; pedido.service.ts:1144,1162,1270 y cobros.service.ts:88 | Pedido pagado queda PENDIENTE; retry puede compensar compromiso de una confirmación ya idempotente. Replay de cobro verificado y distinguir efecto nuevo de efecto ya aplicado antes de compensar |
| ALTO R5 | Lectura NG sin lock global del pedido; numeración comprobante sin lock y búsquedas previas sin UNIQUE de referencia; vta-comprobante.service.ts:306,623 | Carrera entre webhooks, vencimiento y cancelación: duplicados o estados contradictorios. Probar multiinstancia; serializar transición por pedido/operación con CAS/locks y claves duraderas |
| ALTO R6 | Fallo de respuesta Nave cancela/libera; duration_time no ligado a WG y sin cancelación de intención | Intención aceptada remotamente puede seguir pagándose tras liberar. Estado ambiguo durable, consulta/cancelación soportadas por Nave y tratamiento explícito de pago tardío |
| ALTO R7 | Aprobación transferencia usa existencia de vínculo; cobros.service.ts:202,211; pedido.service.ts:1896 | Un cobro parcial podría aprobar el pedido. Exigir total/saldo y pertenencia verificables; no tocar stock al aprobar |
| ALTO R8 | Cancelación NG libera y borra en etapas; vta-comprobante.service.ts:126–160 borra por cobro IDs | Si gestión cobra entre comprobaciones, puede eliminar evidencia. Si un cobro paga varias facturas, el borrado por cobro puede afectar otros vínculos. Confirmar escenarios y cerrar carreras; en WG no copiar borrados NG |
| ALTO R9 | REVISION no despachada; worker WHERE camino WG y estados pendientes; adapter.exigirPedidoNoHistorico | Incumple aviso al local de pagos tardíos/históricos. Canal durable de notificación de dinero, conservando prohibición de mutaciones históricas de venta |
| ALTO R10 | Precio NG se convierte a Number y redondea a pesos; pedido.service.ts:2632–2655; DTO cantidad no entero | Diferencia de centavos/IVA o cantidad rechazada por WG después de iniciar pago si se reutiliza sin adaptar. Cotización WG exacta, cantidades válidas y gate de reserva; preservar formato visual sin centavos por decisión del dueño |
| ALTO R11 | Logs de body comprador, dirección y respuesta de pago; pedido.service.ts:729–774,807,2844 | Exposición de datos personales/posibles datos de proveedor en ensayo. Logs de IDs/códigos saneados, sin body ni secretos; no reutilizar logs actuales para evidencia compartida |
| MEDIO R12 | Cupón se registra después de aprobar, error sólo log, sin UNIQUE par en entidad; pedido.service.ts:2059, cupon.service.ts:195 | Cupón duplicado o reutilizado por concurrencia/fallo. Registro local idempotente y reintentable, sin cambiar reglas comerciales |
| MEDIO R13 | Pedido.total es number sin tipo decimal explícito; entidad:36; outbox verifica lectura persistida | Tipo real de back no revisado aquí. Probar importes fraccionarios en esquema aislado; el guard outbox puede abortar si se pierde precisión |

R1 requiere corrección de seguridad independiente antes de exponer el flujo de pago
al ensayo. No implica autorización para modificar NG en este turno. R8 describe
un escenario condicionado por cobros locales concurrentes/multifactura, no una
prueba de que existan hoy en producción. R10 no autoriza cambiar formatPrice de React.

## 9. Plan mínimo por etapas auditables

Cada etapa requiere autorización de implementación y entrega revisable separada;
no se hace push/deploy/migración por este plan. Se puede desarrollar contra mocks
mientras Federico confirma catálogo; ejecutar el ensayo real depende de esa confirmación.

| Etapa / dependencia | Cambio mínimo propuesto | Criterio de salida |
|---|---|---|
| 0. Contrato y entorno de ensayo | Confirmar /yo, catálogo/cohorte, alta/cobro, reservaVence, cliente existente/nuevo, importes/IVA/envío y documentación Nave. Definir instancia checkout independiente y datos ficticios | Identidad PRUEBA inequívoca y payloads/respuestas sanitizados; URLs callback/webhook de ensayo y ausencia de destinos productivos |
| 1. Base local y cotización WG | Orquestador WG separado del NgErpOperations; DTO fiscal/documento/medio; clave de intento y payload inmutable. Usar contratos/mapper existentes, ajustando lo que confirme WG | Dos confirmaciones iguales → mismo pedido/ALTA; otro cuerpo con misma clave → conflicto. Precios y totales exactos, sin escrituras NG |
| 2. Confirmar reserva antes del pago | Persistir pedido+ALTA en back; despacho existente sin iniciar Nave; leer respuesta correspondiente, reservado y vigencia autoritativa. Estado local de fase de checkout distinto de PENDIENTE genérico | Sin stock/timeout/503/423 → no URL Nave ni instrucciones de transferencia. Respuesta tardía no habilita pago sobre reserva vencida |
| 3. Nave y webhook seguros | Persistir intento/intención y resultado; recuperar por la misma clave. Corregir R1; verificación estricta e inbox/evidencia durable antes de ACK. No confiar sólo en estado del pedido | Doble evento/reinicio → un cobro, mismos IDs; fallo de persistencia no produce ACK de éxito; intención ambigua no genera otro pedido automáticamente |
| 4. Cobro WG y conciliación mínima | Reutilizar COBRO, identidad económica, dependencias y leases. Validar atribución de operación; notificar pagos tardíos/REVISION/históricos por canal explícito seguro | pagadoSinStock/pagoNoCubre/pagoGuardado quedan persistidos y visibles al local; no se confunde 200/404 recibido con pago aplicado |
| 5. Transferencia y comprobante | Tras reserva confirmada mostrar datos; proxy servidor del archivo autorizado por pedido; tipos/tamaño/contenido real y máximo documentado de 5; pagoAVerificar leído de WG | Subir archivo no aprueba pago; se observa pausa de reloj y luego cobro local/estado WG. No usar cron NG ni mutar stock al aprobar |
| 6. Cancelar/liberar y estados | Implementar sólo operaciones y reconciliación necesarias del ensayo; outbox durable, contratos D2 y autorización por pedido. Revisar idempotencia remota antes de reintentar | Cancelación vs cobro/entrega concurrentes resuelta por WG; históricos no mutables; NC distinta de reintegro de dinero |
| 7. Ensayo integrado | UI aislada mínima: confirmación asíncrona/espera, reloj WG, estados de pago/revisión y carrito conservado. NG con flags apagados conserva regresiones | Evidencias de aceptación, cero escrituras NG y ningún secreto en navegador/logs; aprobación humana antes de activación |

Cambios futuros concretos: pedido.service/controller/DTO y resolver/policies para
separar compras WG de bloqueo de escrituras ERP; contrato público mínimo de fase
de checkout; outbox/service/worker/adaptador/client para acciones necesarias;
persistencia back de intención/reserva/transiciones y migraciones manuales a revisar.
tipo de outbox hoy es VARCHAR(5): no agregar LIBERAR/CANCELAR por un cambio sólo
TypeScript. No ampliar a un motor genérico de workflows ni sincronización completa
de todos los documentos para cobrar el primer pedido.

Polling/cancelación/subida del checkout deben autorizarse por titularidad o acceso
limitado al pedido; el token compartido del frontend o conocer externalId no basta.
Reutilizar identidad de confianza disponible, y definir un acceso acotado para
invitados si corresponde. No reabrir el endpoint histórico público para facilitarlo.

## 10. Entorno aislado y pruebas necesarias

El MySQL mínimo de catálogo (12 tablas, cuentas SELECT) **no es suficiente como back
de checkout**. Preparar después, con autorización, otra base back de ensayo con
pedido/pedido_item/outbox/cupones/envíos y las persistencias nuevas; no tocar las
bases preparadas ni copiar clientes reales. ERP metadatos sigue con SELECT, WG
PRUEBA es quien reserva/cobra en su propia base. Las excepciones acordadas de
registro/avisame requieren su alcance propio; este plan no las habilita ni elimina.

El arnés actual de catálogo permite sólo GET y sus flags bloquean compras: no se
debe quitar esa barrera para reutilizarlo. Diseñar una instancia checkout de ensayo
con rutas POST expresamente acotadas, aislamiento de tokens/CA/egress y camino WG
explícito; mantener ERP_SOLO_LECTURA y la última barrera ErpDataSource. Los actuales
guards/policies rechazan compras con esos flags: hay que cambiar el enrutamiento
por operación/camino de forma revisada, no apagar la protección ERP.

Nave debe ser sandbox, con credenciales/POS/callback independientes y un webhook
alcanzable sólo para el ensayo según capacidades reales del proveedor. Confirmar
duración, repetición, consulta y cancelación de intención; no inventar sus rutas.
Definir callbacks desde configuración aislada; eliminar la dependencia del callback
productivo hardcodeado de transferencia para esa rama. No cambiar backend_prod.

Pruebas de salida por fases:

- Unitarias: cotización exacta, cupón/envío/IVA, cliente existente/nuevo, CUIT/DNI,
  medio, cantidades, reserva ausente/vencida, flags NG y autorización de pedido.
- Integración back descartable: doble submit/webhook simultáneo, leases y reinicio,
  error después de cada commit, después de POST remoto y antes del ACK; dinero
  cobrado pero save local fallido; deduplicación económica y conflictos de payload.
- Seguridad: pago de otro pedido, importe/moneda incorrectos, status desconocido,
  HTTP error con JSON, firma si existe, redirección/URL no permitida y logs saneados.
- WG PRUEBA autorizada: reservar antes de Nave/transferir; 422 sin stock; 503 ocupado
  y 429; timeout después de aceptar alta/cobro; mismo pago dos veces; pagoNoCubre;
  pago tardío sin stock; pago sin pedido y posterior alta, sin inventar pedidos para
  un histórico; archivo válido/inválido, máximo documentado de 1,5 MB y cinco archivos.
- Estados: expiración 15/20, pagoAVerificar, cobro parcial/local, cancelación vs cobro,
  entregado no cancelable, NC sin afirmar devolución, consulta/histórico protegido.
- Regresión NG: reserva resta disponible y suma compromiso; aprobación de transferencia
  y su conciliación no mueven stock; con WG apagado conservar reglas, rutas y checkout.

Existen tests de orden confirmar→comprobante→cobro y transferencias en
pedido.service.spec.ts:2490,2925,3242,3271 y tests internos de outbox concurrente,
reinicio y revisión en erp-outbox.integration.spec.ts:206,315,337,392,714. No fueron
ejecutados en esta auditoría ni sustituyen sandbox. El test NG de aprobación usa
respuesta simulada sin external_payment_id/importe, por lo que pasar ese test no
descarta R1. Ampliar verificaciones según comportamiento esperado, no sólo mocks.

**Bloqueantes para el 19/12:** confirmación actual de PRUEBA y contratos necesarios;
resolver gate de reserva, idempotencia de intento y seguridad/persistencia de pagos;
intención Nave de sandbox recuperable; adjuntos/estados/cancelaciones mínimas;
back de ensayo y UI aislada. Las 13 pruebas más pagoNoCubre y ocupado siguen siendo
la aceptación final. Un pedido feliz por API no acredita el checkout completo ni
autoriza producción. Si alguna etapa no llega, delimitar el ensayo y registrar
lo omitido; no sustituir reservas/pagos reales por mocks declarados como integración.
