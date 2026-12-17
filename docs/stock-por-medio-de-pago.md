# Modelo de reserva de stock

## Invariantes

La API usa la misma regla para pagos online y transferencias:

- `cantidad` es la existencia administrada por el sistema de gestion.
- `comprometido` es la parte de esa existencia reservada para pedidos.
- La disponibilidad es `MAX(0, cantidad - comprometido)` por deposito.
- La API no modifica existencia al reservar, aprobar o cancelar.
- Crear comprobantes no incluye una escritura directa de `stk_existencia`.

Los movimientos validos son:

| Evento                         |  `cantidad` | `comprometido` |
| ------------------------------ | ----------: | -------------: |
| Reservar                       | Sin cambios |           `+N` |
| Aprobar                        | Sin cambios |           `-N` |
| Cancelar, rechazar o expirar   | Sin cambios |           `-N` |
| Restaurar una reserva huerfana | Sin cambios |           `-N` |

La disponibilidad publicada por catalogo y lista de espera suma los disponibles
de cada deposito, descontando su comprometido y limitando cada saldo a cero.

## Ciclos de ejemplo

Con `cantidad = 2` y `comprometido = 0`, reservar dos unidades deja
`cantidad = 2` y `comprometido = 2`. La API ve cero unidades vendibles.

- Si el pedido se aprueba, queda `cantidad = 2`, `comprometido = 0`.
- Si se cancela, rechaza o expira, vuelve a `cantidad = 2`,
  `comprometido = 0`.

Online y transferencia ejecutan exactamente los mismos movimientos. Los items
virtuales cuyo codigo comienza con `ENV` no modifican stock y usan el deposito
virtual `ENV`.

## Aprobacion manual administrativa

`POST /pedido/:externalId/aprobar-manual` cambia solamente la cabecera del
pedido a `APROBADO_MANUAL` y registra la fecha de aprobacion. No consulta ni
modifica `pedido_item`, `stk_existencia`, `cantidad` o `comprometido`. Solo
admite pedidos `PENDIENTE` o `ERROR_STOCK` y es idempotente si el pedido ya se
encuentra en `APROBADO_MANUAL`.

`POST /pedido/:externalId/cancelar-manual` cambia solamente la cabecera del
pedido a `CANCELADO_MANUAL`. No consulta ni modifica `pedido_item`,
`stk_existencia`, `cantidad`, `comprometido` o comprobantes. Es idempotente si
el pedido ya se encuentra en `CANCELADO_MANUAL`; rechaza pedidos que ya fueron
`CANCELADO` mediante el flujo normal.

## Atomicidad y compensaciones

Las reservas, confirmaciones y liberaciones se procesan por lote dentro de una
transaccion con bloqueo pesimista. Primero se valida el pedido completo y solo
despues se guardan los cambios; una linea invalida revierte todo el lote.

Si falla el guardado del pedido o la generacion del pago despues de reservar,
se libera el lote: se conserva `cantidad` y se reduce `comprometido`. Si una
operacion critica falla despues de confirmar, se restaura unicamente
`comprometido`, sin modificar `cantidad`.

`POST /stk-existencia/comprometidos/sin-pedido/restaurar` conserva `cantidad` y
reduce `comprometido` solo por el excedente que no corresponde a pedidos
`PENDIENTE` o `ERROR_STOCK`.

La restauracion debe ejecutarse sin creaciones, aprobaciones o cancelaciones de
pedidos en paralelo, porque el stock del ERP y los pedidos viven en conexiones
de base de datos diferentes y no comparten una transaccion distribuida.

## Reservas persistentes y reconciliacion

Cada reserva nueva se registra en `stock_reserva` y `stock_reserva_item` dentro
de la misma transaccion que modifica `stk_existencia`. El pedido guarda el
identificador en `pedido.stock_reserva_id`. Los estados `RESERVADA`,
`CONFIRMADA` y `LIBERADA` hacen idempotentes los reintentos y conservan la fecha
y el motivo del ultimo movimiento. `stock_reserva_evento` conserva el historial
completo sin sobrescribir eventos anteriores. La trazabilidad de un intento se
consulta con `GET /stk-existencia/reservas/:externalId`.

La reconciliacion se ejecuta cada 15 minutos y revisa por defecto reservas con
mas de 30 minutos. Mantiene las asociadas a pedidos `PENDIENTE`, `ERROR_STOCK` o
`REQUIERE_ATENCION`, omite transferencias ya aprobadas, confirma las de otros
pedidos aprobados y libera las que no tienen
pedido o pertenecen a pedidos cancelados. Se puede ejecutar manualmente con
`POST /stk-existencia/reservas/reconciliar?antiguedadMinutos=30`.

Variables disponibles:

- `STOCK_RESERVA_RECONCILIATION_ENABLED` habilita o pausa el proceso.
- `STOCK_RESERVA_RECONCILIATION_CRON` configura su frecuencia.
- `STOCK_RESERVA_RECONCILIATION_AGE_MIN` configura la antiguedad minima.

## Transicion desde el modelo anterior

Este cambio no corrige automaticamente la existencia que ya fue descontada por
la version anterior. Antes de desplegar, auditar reservas activas y movimientos
de gestion para determinar las correcciones necesarias: no se puede inferir
una reposicion de existencia solamente a partir del comprometido actual.

Una reserva creada antes del cambio pudo descontar existencia. Liberarla con
el modelo nuevo resta solo comprometido y no revierte aquella baja historica.
No ejecutar una reposicion masiva sin comprobar los movimientos de cada pedido.

No se requiere migracion de esquema. El cambio de modelo y cualquier ajuste
de datos pendientes deben coordinarse con el sistema de gestion.
