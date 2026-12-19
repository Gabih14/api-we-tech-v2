# V5 — Persistencia financiera aislada

Implementación local del 16/12/2026. Sin migraciones ejecutadas, conexiones a bases,
llamadas a WG/Nave, activación de compras, commits ni despliegues. Continúa pendiente
la validación de esta nueva persistencia con MySQL real. Las validaciones previas de
V3/V4 no validan automáticamente la tabla financiera nueva.

## Alcance implementado

`CheckoutWgPagoService.registrarVerificado()` delega a la bandeja financiera. Esta
entrada es interna: recibe el resultado de un verificador de confianza, **no** el
body de un webhook ni parámetros de React. No se publica un endpoint nuevo ni se
conecta el webhook NG. Los booleanos del DTO no sustituyen la verificación con Nave.

En una transacción `READ COMMITTED` de la conexión **back** se conservan:

1. Evidencia financiera mínima y exacta en `checkout_wg_pago`.
2. Relación con el intento V4 y su operación de preparación persistida.
3. Relación con un pedido local inequívoco `erp_camino=WG`, si existe.
4. Un evento `COBRO` en `erp_outbox` con la identidad financiera estable.
5. El intento en `REVISION`, sin modificar su precio ni su operación de preparación.

La transacción no abarca HTTP. No modifica `pedido.estado`, totales del pedido,
facturas, stock, ERP, checkout NG ni transferencias NG. No crea un `ALTA`, un pedido
local sustituto ni una nueva reserva. El pedido local únicamente se consulta y se
bloquea para verificar su correspondencia; el vínculo se guarda en ledger/outbox.

Un pago verificado puede registrarse aunque los adaptadores estén deshabilitados,
la reserva haya vencido o WG esté en mantenimiento. Su recepción no es una compra
nueva. El ACK del futuro webhook debe emitirse únicamente después de resolver esta
entrada; un error de persistencia debe producir respuesta no exitosa y reintento.

## Identidad e importes

- `operacionPreparacion`: identidad V4 de la preparación; no es el cobro.
- `operacion`: identidad financiera estable asignada/verificada por el proveedor.
- `referencia`: referencia financiera verificable, también estable.
- UNIQUE separados sobre hashes de medio + operación y medio + referencia.
- El ID de observación incluye importe, moneda, intento, externalId y correlación.
  Reenvíos idénticos reutilizan registro/outbox, incluso tras reiniciar.
- Un importe o vínculo contradictorio para la misma operación/referencia conserva
  otra observación en revisión, congela el original y no genera otro cobro enviable.
  Repetir el mismo conflicto tampoco crea nuevas filas.
- La outbox usa las mismas claves económicas del flujo existente. Si ya existe un
  evento de otro flujo, se conserva una observación propia en revisión sin tomarlo,
  despacharlo ni modificarlo.

`importeCentavos` es string entero positivo, almacenado en `DECIMAL(32,0)`. La
representación decimal de `/cobro` se construye con `BigInt`. Solo se usa `number`
para el campo heredado de centavos si es un entero seguro; en caso contrario se
conservan todos los dígitos y se exige revisión, sin despacho. Monedas distintas de
ARS también se conservan en revisión: no se convierten automáticamente.

La evidencia incluye exclusivamente las referencias e importes del DTO seleccionado.
No conserva bodies de webhooks, respuestas completas, tokens, datos de tarjeta ni
datos personales. La respuesta WG se reduce a estado HTTP, señales permitidas y un
hash para reconocer la finalización ya confirmada. Las referencias financieras
almacenadas siguen requiriendo protección de acceso y retención acordada.

## Estados financieros y recuperación

| Estado         | Significado                                                                           |
| -------------- | ------------------------------------------------------------------------------------- |
| `PENDIENTE_WG` | Evidencia durable y COBRO preparado para despacho explícito futuro.                   |
| `INCIERTO_WG`  | No hay resultado concluyente. Conservar y conciliar.                                  |
| `GUARDADO_WG`  | WG reconoce fondos guardados; aplicación de la operación pendiente.                   |
| `RECIBIDO_WG`  | Respuesta directa 200 válida para el externalId; entrega del evento completada.       |
| `REVISION`     | Identidades conflictivas, referencias no verificables o resultado que exige revisión. |

Ninguno significa `APROBADO`, devolución realizada o aplicación financiera demostrada.
La vista devuelve `aplicadoConfirmado:false`, incluso con saldo cero.

`recuperar(id)` vuelve a buscar las referencias en la misma base: puede vincular el
intento que apareció después o un pedido local WG creado posteriormente. No crea
pedidos. Solo reabre revisiones por intento/preparación ausentes cuando la evidencia
inmutable ya permite correlacionarlos; no reabre conflictos ni rechazos remotos.
Si falta `operacionPreparacion` en la propia evidencia, requiere revisión: no se
inventa ni se reemplaza silenciosamente. Si faltan operación/referencia financiera
estable o importe exacto, la entrada se rechaza sin ACK; el futuro verificador debe
resolverlos antes de confirmarla. No existe todavía una interfaz de revisión humana.

La ausencia de pedido local permite conservar el pago con `pedido_id=NULL` y, si la
correlación con el intento es válida, el futuro despacho de `/cobro`. Esto cubre una
caída entre la preparación/pago y la materialización local. Un pedido NG o varios
pedidos para el mismo externalId impiden el despacho; nunca se cambia su camino.

### COMMIT y concurrencia

Se bloquean filas con `pessimistic_write`. Los UNIQUE son la última defensa frente
a dos inserciones simultáneas. Se reintenta hasta tres veces toda la transacción con
las mismas identidades ante duplicados, deadlocks o fallo de conexión. Si no puede
confirmarse, se devuelve 503 `PAGO_WG_PERSISTENCIA_NO_CONFIRMADA`; no se acusa recibo.

Si COMMIT se aplicó pero se perdió su ACK, el reintento encuentra el mismo registro.
No se borra evidencia ni se compensa con una devolución automática.

El despachador interno reclama outbox con token y lease de 30 segundos. Un reclamo
propio cuyo ACK se perdió se recupera con el mismo token, sin otro envío. Si el
proceso murió durante/después del HTTP, el lease vencido obliga a **consultar**.
La finalización guarda un recibo token/hash en la misma transacción que el resultado:
perder el ACK final no repite HTTP. Otro reclamo o una respuesta tardía no puede
sobrescribir el resultado nuevo. No hay cron nuevo ni renovación automática del lease;
un futuro adaptador deberá limitar sus tiempos de espera a ese contrato.

### Respuestas WG

| Respuesta                                               | Persistencia y siguiente acción                                                           |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 423                                                     | Mantiene pendiente con backoff; sin límite de 12 intentos que descarte fondos.            |
| 404 + `detalle.pagoGuardado:true`                       | `GUARDADO_WG`, solo verificar; no reenviar ni crear pedido.                               |
| 422 + `detalle.pagadoSinStock:true`                     | Fondos recibidos y `REVISION`; no aprobar, reservar otra vez ni devolver automáticamente. |
| `pagoNoCubre`, histórico, 401/403 o rechazo contractual | Revisión conservando cualquier señal de fondos recibidos.                                 |
| 429 / 503 `ocupado:true` o `sinBase:true`               | Esperar y mantener identidad. 429 espera al menos 60 segundos.                            |
| Timeout, red, 5xx ambiguo o 200 inválido                | Conciliar; no asumir fallo del cobro ni repetir su envío.                                 |
| 200 directo válido                                      | Evento recibido; no confirma aplicación ni actualiza pedido.                              |
| GET con saldo cero                                      | No demuestra que se aplicó nuestra operación. Verificar o revisión.                       |

`recibido_wg` es monotónico: un error posterior no borra una recepción conocida.
Backoff entre 15 segundos y 15 minutos. Los errores de permisos requieren resolución
humana; no se reintentan sin límite credenciales incorrectas.

## Aislamiento de la outbox

Las acciones nuevas `V5_ENVIAR`, `V5_CONCILIAR`, `V5_VERIFICAR` caben en el VARCHAR(14)
actual; no se agregan tipos de operación. El worker existente reclama exclusivamente
sus acciones anteriores (`ENVIAR`, `CONCILIAR`, `VERIFICAR_PAGO`), aun con leases
vencidos. Su comportamiento NG y las operaciones anteriores no se rediseñan.

`CobroFinancieroWgPort` permite simular despacho/consulta. Su única implementación
instalada es `CobroFinancieroWgDeshabilitado`. Los puertos de preparación de pagos y
reserva también continúan deshabilitados. `CheckoutWgReservaModule` sigue fuera de
`AppModule`, sin endpoints, workers ni compras WG habilitadas.

## Migración propuesta, no ejecutada

`migrations/20261216_checkout_wg_pago.sql` crea únicamente `checkout_wg_pago`.
Incluye UNIQUE financieros, PK, FK RESTRICT a intento/pedido/outbox/conflicto, índices
de conciliación y CHECK de importe, estado y forma de conflicto. Las FK opcionales
permiten registrar evidencia sin referencias disponibles todavía.

Requiere previamente las estructuras aprobadas `pedido`, `erp_outbox`, su migración
`20261209_outbox_revision_pagos.sql` (pedido nullable, clave_pago y erp_camino), y V4
`20261212_create_checkout_wg_intento.sql`. La migración V4 original exige base vacía:
**no se vuelve a ejecutar sobre un ensayo existente**. No hay ALTER de tablas NG.

El guard exige `we_tech_checkout_test`, UUID/hostname esperados proporcionados por el
operador, MySQL **8.0.46**, InnoDB y compatibilidad de las columnas FK/outbox. No admite
un esquema productivo. Usar cliente batch sin `--force` ni reconexión automática;
detenerse ante cualquier error. Este informe no autoriza su ejecución.

Rollback de código: conservar la tabla y eventos financieros; no borrar filas ni
quitar restricciones. No volver a habilitar un worker antiguo sin el filtro V5:
podría reclamar esos eventos. Tampoco descartar pagos porque el módulo quede dormido.

## Validación local ejecutada

Archivos de esta entrega:

| Archivo                                                      | Cambio                                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `src/erp/checkout-wg/checkout-wg-financiero.entity.ts`       | Nueva entidad, estados e ingreso interno verificado.                                   |
| `src/erp/checkout-wg/checkout-wg-financiero.service.ts`      | Registro transaccional, correlación, recuperación y despacho simulado mediante puerto. |
| `src/erp/checkout-wg/cobro-financiero-wg.port.ts`            | Puerto interno y única implementación instalada deshabilitada.                         |
| `src/erp/checkout-wg/checkout-wg-financiero.service.spec.ts` | 51 pruebas nuevas con simulador transaccional.                                         |
| `src/erp/checkout-wg/checkout-wg-pago.service.ts`            | Conexión del coordinador al registro financiero.                                       |
| `src/erp/checkout-wg/checkout-wg-reserva.module.ts`          | Inyección de persistencia/puerto; continúa fuera de AppModule.                         |
| `src/erp/checkout-wg/checkout-wg.types.ts`                   | Código interno de revisión por evidencia financiera.                                   |
| `src/erp/outbox/erp-outbox.entity.ts`                        | Acciones financieras aisladas, sin nuevos tipos de operación.                          |
| `src/erp/outbox/erp-outbox.service.ts`                       | Filtro para impedir el reclamo V5 por el worker anterior.                              |
| `migrations/20261216_checkout_wg_pago.sql`                   | Creación manual propuesta; no ejecutada.                                               |
| `docs/checkout-wg-v5-persistencia-financiera.md`             | Alcance, garantías, pruebas y dependencias de esta entrega.                            |

Los archivos `src/pedido/*`, AppModule, frontend y configuraciones no se modificaron.

- Jest: 59 pruebas en los dos archivos V5 (51 nuevas de persistencia y 8 existentes
  del coordinador); 20 regresiones de revisión/corte de la outbox existente.
- TypeScript `tsc --noEmit --incremental false`.
- ESLint dirigido al código y pruebas V5 modificados.
- Prettier dirigido y `git diff --check`.

El simulador transaccional usa copias por transacción, UNIQUE/FK simulados y fallos
antes/después de COMMIT. Cubre 16 avisos simultáneos, reinicio, conflictos, pagos
parciales/tardíos, transferencias, referencias ausentes, límites de precisión,
reclamos simultáneos, fencing, 423 prolongado y clasificación de respuestas.

**No ejecutado:** migración, integración nativa MySQL de esta tabla, HTTP real o
webhooks reales. El simulador serializa transacciones; no acredita el comportamiento
real del optimizador, locks InnoDB, deadlocks, charset/FK o durabilidad del servidor.
Antes de usarla debe ensayarse en MySQL 8.0.46 descartable con conexiones concurrentes,
UNIQUE/FK reales y pérdida de conexión alrededor de COMMIT. No se repitieron suites
V3/V4 ni se modificó su validación previa.

## Bloqueantes para completar V5 y Nave sandbox

1. Autorizar y validar la migración nueva en back descartable, con esquemas previos
   compatibles y configuración de durabilidad InnoDB acordada. No usar producción.
2. Implementar un verificador Nave aislado que acredite servidor a servidor estado,
   importe/currency exactos, referencia/operación estable y vínculo al intento y a la
   intención preparada. Falta conectar este resultado al ingreso durable y decidir
   el ACK/reintento del webhook. No reutilizar el webhook NG sin separación explícita.
3. Definir la materialización del pedido local WG; esta etapa solo lo vincula cuando
   ya existe. Revisar la representación exacta de sus totales antes de crearlo:
   no aprovechar una columna/transformación NG que pierda centavos.
4. Confirmar con WG cómo atribuir el cobro a su operación después de un resultado
   incierto o `pagoGuardado`, incluyendo pagos parciales y `pagadoSinStock`. La consulta
   de pedido/saldo vigente no basta. Confirmar semántica idempotente real de `/cobro`.
5. Implementar el adaptador real y el disparador de recuperación de forma separada y
   autorizada; siguen ausentes. Agregar revisión humana y monitoreo de pendientes
   antes de habilitar compras. No habilitar V6/V7 como parte de esta entrega.

Para sandbox se necesitan credenciales y POS exclusivamente de prueba de Nave,
URLs de autenticación/pagos de sandbox, audience, callback HTTPS de ensayo accesible
y política confirmada de autenticación/validación de webhooks y consulta de pagos.
Los nombres de configuración existentes son `NAVE_AUTH_URL`, `CLIENT_ID`,
`CLIENT_SECRET`, `NAVE_AUDIENCE`, `NAVE_POS_ID`, `NAVE_PAYMENT_URL`, `CALLBACK_URL` y
`NAVE_PAYMENT_CHECK_ALLOWED_HOSTS`; enumerarlos no configura ni habilita V5. Sus
valores sandbox deben quedar fuera de Git y separados de los de producción.
También se requiere CA/token WG PRUEBA y autorización específica para el futuro
ensayo de cobros, que **no** se realizó ni se habilitó aquí. Acordar límites de tiempo,
reintentos y fixtures de Nave para aprobado, duplicado, pendiente y pago tardío.
