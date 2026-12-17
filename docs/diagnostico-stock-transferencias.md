# Diagnostico de stock en transferencias

La creacion de pedidos por transferencia registra lecturas nuevas de
`stk_existencia`, por SKU y deposito, con el prefijo `STOCK_PEDIDO_OBSERVADO`:

- `DESPUES_RESERVA`: inmediatamente despues de terminar la reserva.
- `DESPUES_COMPROBANTE`: inmediatamente despues de crear el comprobante.

Cada registro incluye `pedido`, `reserva_id`, `item`, `deposito`, `cantidad`,
`comprometido`, las fechas de inicio y fin de lectura y, en la segunda etapa,
el tipo y numero del comprobante. Los decimales se conservan tal como devuelve
la base. Los SKU virtuales `ENV*` no se consultan y los pares SKU/deposito
repetidos se leen una sola vez por etapa.

El registro anterior `STOCK_PEDIDO_CREADO` conserva los valores calculados por
la reserva; los registros nuevos muestran valores leidos de la base despues
de finalizar esa transaccion.

Para observarlos en el servidor:

```sh
docker logs --timestamps --since 30m backend_prod 2>&1 | grep -E 'STOCK_PEDIDO_(CREADO|OBSERVADO|LECTURA_FALLIDA)'
```

Si una lectura falla, aparece `STOCK_PEDIDO_LECTURA_FALLIDA` con el pedido,
la etapa, el SKU y el deposito. Ese fallo no rechaza el pedido ni libera stock.

Una diferencia entre etapas permite localizar el intervalo de la baja, pero
no identifica por si sola a su autor: otros procesos o pedidos pueden mover
stock entre lecturas. Estos registros no reconstruyen movimientos anteriores
al despliegue. La trazabilidad historica de la reserva se consulta mediante
`GET /stk-existencia/reservas/:externalId`.

La reserva y la aprobacion no modifican `cantidad`: al reservar aumenta
`comprometido` y al aprobar disminuye. El movimiento de existencia corresponde
al sistema de gestion. La conciliacion no vuelve a mover transferencias aprobadas.
