# E1-2D1 — Protección del corte y pedidos históricos

Implementación local sobre `12c0864`, 09/12/2026. No conecta checkout WG, no
implementa liberaciones/cancelaciones WG (D2), no aplica los parches antiguos.
Las herramientas/documentos D0 que ya estaban en el árbol se conservan aparte.
Correcciones de auditoría: validación NAVE durante corte, transferencias WG con
ERP SQL bloqueado e idempotencia económica compartida C/D1. Procedimiento manual
en [despliegue E1-2C + D1](despliegue-erp-e1-2c-d1.md).

## Controles y valores predeterminados

| Variable | Default | Efecto |
| --- | --- | --- |
| `TIENDA_MANTENIMIENTO` | `false` | Rechaza nuevas compras antes de consultar contacto, reservar o guardar pedido. Bloquea escrituras directas ERP y detiene nuevos despachos del worker WG. |
| `ERP_SOLO_LECTURA` | `false` | Bloquea escrituras directas ERP desde HTTP, servicios y cron; permite back. En D1 también rechaza checkout porque todavía necesita NG. Mantener después del corte. |

Sólo se admiten true/false (ignorando espacios y mayúsculas) en el arranque.
Fuera del arranque validado una configuración desconocida falla cerrada.
`WG_API_ACTIVA=true` sigue impidiendo arrancar; no se habilita WG en D1. La
política también considera esa bandera como bloqueo ERP para evitar que una
futura habilitación abra el camino directo. `WG_PAUSA` conserva su significado
de pausa de despacho; no cambia por sí sola el ERP ni bloquea NG.

NG con ambos controles desactivados conserva cálculo, reservas, comprobantes,
cobros, expiración y recuperación previos. No se cambia la regla de transferencias:
reserva al crear; aprobación habitual y conciliación de aprobadas sin movimiento
de stock. La divergencia heredada de recuperación a APROBADO no se corrige aquí.

## Barreras de escritura y operaciones mixtas

- `erp-write-policy.ts`: decisiones centralizadas y errores HTTP 503 con código
  `ERR_TIENDA_MANTENIMIENTO` o `ERR_ERP_SOLO_LECTURA`.
- `erp-write.guard.ts`: evita entrar a rutas ERP administrativas bloqueadas,
  conservando autenticación y rate limiting existentes. Permite direcciones en
  back, grupos de colores, vínculos legacy, desactivación del puente local de
  color, cupones, usuarios, delivery y consultas POST sin escritura ERP.
- `erp-data-source.ts`: reemplaza sólo el DataSource ERP predeterminado; comprueba
  cada query/stream antes del driver. Repositorios, SQL directo y transacciones
  de servicios internos quedan cubiertos aunque no pasen por HTTP. La conexión
  `back` usa el DataSource TypeORM original.
- La lista SQL permite SELECT/SHOW/DESCRIBE sencillos y control transaccional;
  rechaza escrituras, procedimientos, múltiples sentencias, comentarios,
  SELECT INTO y lecturas con locks. Es deliberadamente conservadora: alguna
  lectura compleja podría necesitar revisión. No se imprime SQL ni parámetros.
- Checkout, intención de pago y operaciones NG sobre pedidos tienen preflight
  antes de efectos locales/ERP. El adaptador NG comprueba sus operaciones de
  escritura. Colores comprueba antes de operaciones que mezclan ambas bases.
- Expiración (incluida llamada directa a `run`), aprobación automática y
  conciliación NG se omiten durante bloqueo, antes de consultar pedidos.
- Aprobar/cancelar manualmente un NG sólo afecta back y sigue permitido. Para
  WG se rechaza ese atajo: podría contradecir pagos/outbox pendientes. El local
  gestiona esos pedidos en WG. No se implementa sincronización D2.

La barrera SQL protege los accesos TypeORM usados por este repositorio, no es
un parser SQL ni una frontera frente a SQL arbitrario, funciones con efectos o
conexiones nativas añadidas fuera de ella. Retirar permisos de escritura del
usuario ERP en el corte sigue siendo obligatorio. El usuario de back no debe
tener permiso para escribir ERP mediante SQL cruzado. No se usa `read_only`
global de MySQL, porque back debe seguir escribiendo.

Los flags son configuración de proceso, no una API de cambio en caliente.
Antes del corte, drenar solicitudes/transacciones/leases y reemplazar o detener
todas las instancias antiguas; una operación ya enviada no puede deshacerse
cambiando una bandera. No se ofrece atomicidad distribuida entre ERP y back.

## Históricos

Entrada optativa nueva: `GET /pedido/:externalId/erp-historico`, con `AuthType('read')`
y el guard existente. **Desde la correccion de seguridad del 10/12/2026 la ruta
esta temporalmente bloqueada:** un token READ valido recibe 403
`ERR_HISTORICO_DESHABILITADO`, sin consultar back ni WG. No hay identidad
administrativa con permisos verificables disponible en este endpoint.
Ver [restriccion y habilitacion posterior](seguridad-historicos-d1.md).
El GET de pedido habitual continúa mostrando datos locales, sin cambios.
Lo siguiente describe el servicio interno, no un acceso HTTP habilitado.
La consulta histórica exige pedido local NG, hace únicamente GET a WG y nunca
guarda un cambio de estado/camino ni reenvía el alta.

| Resultado | Respuesta de la tienda |
| --- | --- |
| 200 con identidad verificable y `caminoViejo:true` | `consulta:HISTORICO`, estado local/remoto, factura vigente/saldo y documentos de NC/reemplazo con campos limitados. Sin cliente, token, IDs internos WG ni payload completo. |
| 200 sin confirmar camino viejo | `consulta:REQUIERE_REVISION`, estado local intacto. |
| 404 ordinario | `consulta:NO_ENCONTRADO_EN_WG`, estado local intacto. El GET local sigue disponible. No recrea. |
| 401/403, red, contrato inválido o `sinPedidos` | Error 503 sanitizado, sin presentarlo como histórico inexistente. |

El mapper conserva `caminoViejo`, factura/saldo/NC/reemplazo y permite ausencia
de ID numérico WG en un histórico, pero sigue exigiendo `pedido.externalId` y
`origen:tienda` verificables y un estado conocido. Si el contrato real difiere,
se detiene para revisión: D0 todavía no obtuvo fixtures reales de WG.
El endpoint público sólo proyecta tipo, comprobante y total de cada documento;
otras formas del contrato requieren revisión, no se infieren.

Antes de cada POST de alta/cobro del adaptador WG se consulta el pedido. Una
respuesta histórica bloquea ese POST. Error de autenticación/red/contrato no
autoriza escribir. Sólo una entrada explícita de ALTA nueva permite un 404
ordinario remoto; la consulta histórica no invoca jamás esa entrada, y la outbox
no acepta crear un alta si existe ya el externalId local (sea NG o WG).
El preflight agrega llamadas GET y debe incluirse en las cuotas de WG.
Ante una carrera/cambio de ambiente después del GET se depende también del
rechazo de históricos en WG; no se puede garantizar atomicidad GET→POST.

El worker retiene históricos en REVISION. Si consulta saldo cero y factura/cobro
sin correspondencia con la operación propia, conserva REVISION **sin aprobar**
el pedido local. Es un endurecimiento respecto de C: la evidencia de un pago
de mostrador no se atribuye automáticamente a nuestro evento. La actualización
local ante cobro propio confirmado por su POST mantiene el comportamiento C.

## Pagos durante bloqueo

El webhook de un pedido NG o sin cabecera local durante bloqueo:

1. Valida URL del proveedor y verifica por HTTP con credencial de servidor.
   No sigue redirecciones; timeout 5 s. HTTP no exitoso, red, JSON malformado,
   objeto vacío, `payment:null`, errores del proveedor o estado desconocido
   producen 502 sanitizado y reintentable, sin ACK exitoso. HTTP 200 no implica
   aprobación. PENDING/REJECTED/CANCELLED/REFUNDED verificados responden con su
   `estadoPago` distinto, sin acreditar ni guardar un pago aprobado.
2. Sólo un estado APPROVED obtenido del proveedor genera evidencia de pago.
   Mapea IDs, operación, medio/tarjeta e importe ARS de esa respuesta, no del
   webhook. Prioriza el externalId verificado; identidad o importe incompletos
   se conservan como tales, sin aprobación ni cobro automático.
3. Guarda en la **misma outbox** con `tipo:COBRO`, `estado:REVISION`, cuerpo
   despachable nulo, pedido/camino local cuando existan. No crea pedido ni ALTA.
4. Deduplica con las claves únicas de operación/referencia existentes y compara
   identidad económica (pedido, medio, referencia, operación, importe, moneda,
   tarjeta e identidad verificada), sin incluir el cuerpo HTTP ni el motivo de
   revisión. Un reintento C de una REVISION D1 devuelve la misma fila: no falla
   por el cuerpo nulo ni rearma el cobro. Una diferencia real conserva una
   variante adicional deduplicada, enlazada por `depende_de`, y detiene el cobro
   original si aún está PENDIENTE/BLOQUEADA. No sobrescribe evidencia ni marca
   localmente como pagado.
5. Sólo acusa recepción después de guardar. Si falla back, devuelve error para
   que el proveedor reintente; no confirma recepción en memoria ni en logs.

No es una nueva cola ni un segundo worker. REVISION no es reclamable, y las
filas NG/sin camino tampoco pertenecen al despacho WG. No rearmar esas filas
manualmente como PENDIENTE. Los valores privados quedan en back bajo los mismos
controles que los pagos C; no se guardan webhooks crudos ni URLs de verificación.

La entrada interna `registrarTransferencia` conserva evidencia para revisión
durante mantenimiento para NG/WG, y durante bloqueo ERP si el pedido es NG.
Para WG, fuera de mantenimiento, `ERP_SOLO_LECTURA` no impide registrar y
despachar la operación por API; nunca habilita SQL ERP. NG sin bloqueo sigue
rechazado por esa entrada exclusiva del camino WG. Requiere referencia/operación/importe
confirmados por un origen confiable: D1 no incorpora endpoint, integración
bancaria ni acredita pagos por subir un comprobante.

## Migraciones C y D1: ejecutadas sólo en servidor descartable

`migrations/20261209_outbox_revision_pagos.sql` hace nullable `pedido_id` y
`erp_camino` en `erp_outbox` para pagos sin cabecera. No cambia pedido ni stock.
Mantiene las claves únicas C; la aplicación sigue con `synchronize:false`.

Se ejecutaron `20261207_create_erp_outbox.sql` y luego el ALTER D1 en MySQL
8.0.43 recién inicializado y descartado al terminar. Se comprobaron columnas,
tipos, índices sin cambios, NULL, transacciones, UNIQUE concurrentes, persistencia
tras reinicio y worker que no reclama REVISION. No se ejecutaron en bases
existentes ni producción. MariaDB queda pendiente por falta de binario local.
Antes de desplegar, revalidar destino y esquema, backup y artefacto compatible
según la guía manual; estas pruebas no autorizan migrar ni habilitar el corte.

Si falta la migración o back no está disponible, el webhook falla y no acusa
recepción. Supervisar reintentos y plazo de retención del proveedor: esa
dependencia operativa no desaparece con la outbox.

Sin referencia ni operación verificables no se puede distinguir matemáticamente
un reintento de dos pagos idénticos. Cada recepción sin ambos identificadores
se conserva como una observación separada REVISION con clave aleatoria, moneda
e importe original, sin cuerpo despachable; no es un conteo acreditado de pagos.
Conservar más observaciones es preferible a fusionar pagos distintos. Una
referencia externa inválida para el contrato (por ejemplo, longitud >64) rechaza
la recepción sin ACK; debe resolverse antes de que agoten los reintentos. No se
truncan identificadores ni se inventa identidad para aprobar automáticamente.

## Pruebas y límites de validación

Pruebas locales con mocks: política y SQL antes del driver; HTTP con controladores
y autenticación originales; crons; preflight mixto de colores; back escribible;
histórico 200/404/401/403/red; prohibición de POST histórico; webhook aprobado,
verificación fallida y persistencia fallida; deduplicación/concurrencia simulada
y variantes conflictivas; worker en mantenimiento, histórico y cobro ambiguo.

La suite general vuelve a comprobar las regresiones NG con flags desactivados.
La integración usa `test/support/disposable-mysql.ts`: no carga `.env`, inicia
un proceso servidor propio con directorio nuevo y verifica host, puerto,
hostname, datadir, versión y esquema aleatorio ausente antes de escribir. Incluye
la suite anterior y casos nuevos de migraciones, C/D1 concurrentes con UNIQUE,
reinicio y permisos separados (ERP SELECT/back escribible). WG es HTTP mock
local, no API real. No se considera validada una versión MariaDB no ejecutada.

Resultados locales previos a estas correcciones (históricos, no resultado actual):

- TypeScript: `tsc -p tsconfig.build.json --noEmit --incremental false`, correcto.
- Jest completo: **61 suites aprobadas, 673 pruebas aprobadas**, una suite
  MariaDB omitida con 16 pruebas. `ERP_OUTBOX_MARIADB_BIN` se dejó vacío sólo
  en el proceso de pruebas para impedir la ejecución de migraciones temporales.
- Herramienta D0: 24 pruebas locales aprobadas, sin red.
- `git diff --check`: correcto (Git advierte normalización LF/CRLF).

Los resultados históricos se conservaron en `.tmp/d1-jest-final.json` (ignorado
por Git). La validación actual de las correcciones se registra en la guía de
despliegue y `.tmp/d1-correcciones-final.json`. No hay pruebas contra WG, NAVE
real, bases locales existentes ni producción.

## Archivos D1

- Nuevos: `src/erp/erp-write-policy.ts`, `erp-write.guard.ts`, `erp-data-source.ts`;
  `src/pedido/pedido-historico.service.ts` y `.controller.ts`; migración nullable
  y este documento.
- Conexión/contratos: `src/app.module.ts`, `src/erp/erp.config.ts`,
  `contracts/pedido-erp.ts`, `ng-erp.adapter.ts`, `wg/wg-api-error.ts`,
  `wg/wg-erp.adapter.ts`.
- Consumidores: `pedido.service.ts`, `.controller.ts`, `.module.ts`,
  `pedido-expiration.service.ts`, `colors/colors.service.ts`.
- Persistencia: `outbox/erp-outbox.entity.ts`, `.service.ts`, `.worker.ts`.
- Correcciones: `outbox/pago-identidad.ts`, `nave-payment-verification.ts`,
  mapper NAVE con moneda/importe original, fixture aislado
  `test/support/disposable-mysql.ts` y guía manual de despliegue.
- Pruebas nuevas: `erp-cutover.spec.ts`, `erp-write-http.spec.ts`,
  `pedido-historico.service.spec.ts`, `erp-outbox-revision.spec.ts`,
  `erp-outbox-cutover.spec.ts`; actualizadas `pedido.service.spec.ts`,
  `wg-http.spec.ts` y `erp-outbox.integration.spec.ts`.

## Revisión humana antes del siguiente paso

- [ ] Revisar rutas protegidas/excepciones y preflights mixtos; incluir futuras
  rutas y conexiones fuera de TypeORM en el inventario.
- [ ] Confirmar contrato histórico real, particularmente identidad y documentos.
- [ ] Aprobar tratamiento de importes/identidades incompletos y variantes de pago;
  nunca rearmarlos o atribuir un cobro de mostrador automáticamente.
- [ ] Definir retención, acceso, procedimiento y responsables de REVISION.
- [ ] Confirmar esquema C/D1 y pruebas persistentes en copia aislada autorizada.
- [ ] Ensayar drenaje y ERP con usuario SELECT/back con permisos propios, sin
  procesos antiguos ni servicios reales; D1 no cambia permisos MySQL.
- [ ] Para rollback: sólo nuevas altas vuelven a NG. Revisar pagos/históricos
  anteriores antes de retirar el bloqueo: D1 no tiene un marcador persistente
  de fecha de corte que los separe de nuevas altas NG al volver atrás. No
  reactivar procesadores NG históricos indiscriminadamente.
- [ ] Antes de D5, revisar e implementar diseño de fecha/época persistida de
  corte y rollback NG selectivo. Es obligatorio y no está resuelto por D1.
- [ ] Autorizar por separado pruebas WG PRUEBA, migraciones, deploy y D2.
