# E1-2A: camino ERP por pedido

`AdaptadorERP` define las lecturas de checkout que usa la tienda con tipos
independientes de TypeORM y de los servicios ERP. `NgErpOperations` conserva el
contrato heredado de catálogo, stock, comprobantes, cobros y contacto. En ese
contrato, `crearPedido` sigue reservando stock y `cancelar` sigue operando sobre
el comprobante. La verificación de cobro y la cancelación de comprobantes
reciben referencias estructurales del pedido. El mismo `NgErpAdapter` implementa
ambos contratos.

`ErpResolver` asigna NG a cada alta y exige la marca persistida al resolver una
operación ERP de un pedido existente. Una marca ausente o un camino que todavía
no está disponible detiene la operación. Los crons de expiración y aprobación
automática consultan pedidos NG. La conciliación de reservas existentes sigue
siendo una operación de NG. El controlador de pedidos omite la marca interna en
las respuestas HTTP, incluso en los resultados paginados.

## Migración y orden de despliegue

1. En una copia de `BACK_DB_NAME`, verificar que `pedido` tenga el esquema
   esperado y que no existan la columna ni el índice nuevos. Medir el tiempo y
   bloqueo del ALTER en la versión de MySQL usada por la tienda.
2. En un cambio de esquema autorizado, usar
   `migrations/20261207_add_erp_camino_to_pedido.sql` en la base de la tienda.
   El default NG inicializa los pedidos históricos y permite que una instancia
   de la versión anterior siga creando pedidos durante el despliegue.
3. Antes de arrancar la versión nueva, verificar con `SHOW CREATE TABLE pedido`
   que la columna sea obligatoria, tenga default NG y figure en el índice.
   Confirmar que `SELECT erp_camino, COUNT(*) FROM pedido GROUP BY erp_camino`
   muestre sólo NG si existen pedidos. Mantener `WG_API_ACTIVA=false`.
4. Para volver al código anterior durante E1-2A se puede conservar la columna.
   Cualquier retiro posterior de la columna requiere un cambio de esquema
   separado y que las instancias que la usan ya estén fuera de servicio.

La migración es obligatoria antes de desplegar el código aun con WG desactivado.
La unicidad de `external_id` y el saneamiento previo de duplicados se evalúan
al incorporar la bandeja de salida.

## Regla para E1-2C

Fuera de un procedimiento explícito de corte, `WG_PAUSA` sólo controla el
despacho. Por sí sola no cambia el camino ERP asignado a los pedidos nuevos.
El procedimiento de corte debe seleccionar expresamente el camino de las altas
diferidas. Los pedidos existentes y sus pagos conservan el camino persistido.

## E1-2C/D: compatibilidad confirmada por WG

- Los pedidos creados por la API de WG quedan vinculados a su `externalId`.
  Ese identificador se usa para consultar el pedido, registrar cobros,
  liberar reservas, cancelar y consultar comprobantes por la API.
- Un pedido histórico conserva `erp_camino=NG`. Si tiene factura, el local
  puede encontrarla y gestionarla en WG mediante el número de pedido registrado
  en la factura. Esa gestión local es independiente de la consulta operativa
  por API de pedidos WG. Se excluyen la migración automática de históricos y
  su reenvío mediante `POST /pedidos`.

## E1-2C/D: procedimiento de corte y vuelta a NG

1. **Preparación del corte.** Desde la noche del 31/12 la tienda deja de aceptar
   cobros. Las transferencias del tramo previo al corte tienen un vencimiento
   de cuatro horas. Confirmar la hora operativa de cierre y verificar que el
   conteo de pedidos NG pendientes de pago sea cero antes de habilitar WG para
   nuevas altas. Si quedan pendientes, resolverlos con el local antes del cambio
   de camino.
2. **Pago fuera de término.** WG lo registra como «pago sin pedido» para que el
   local lo resuelva. El backend conserva la referencia disponible para
   seguimiento y evita reabrir o aprobar automáticamente el pedido histórico,
   reenviarlo a WG o iniciar otro cobro. Esta situación se distingue de un
   cobro WG recibido antes del alta de un pedido WG, que sigue el contrato de
   esa API.
3. **Vuelta a NG por falla grave.** El cambio de camino aplica a pedidos nuevos.
   Las facturas emitidas por WG siguen visibles desde NG en la misma base.
   Los pedidos WG abiertos se resuelven en el local y conservan su marca WG.
   E1-2C debe permitir identificar las operaciones WG pendientes, fallidas o
   con resultado incierto por `externalId`, tipo, estado y referencia de pago
   cuando exista. Se mantienen para revisión y conciliación con el local,
   sin derivación, recreación ni cobro automáticos por NG.

## Pruebas de aceptación previstas para E1-2C/D

| Fase | Escenario | Resultado esperado |
| --- | --- | --- |
| E1-2C | Pago recibido después del vencimiento de cuatro horas o fuera de la ventana del corte | El registro queda identificable para resolución del local como «pago sin pedido». El backend conserva la referencia y no reabre, reenvía ni vuelve a cobrar el pedido. |
| E1-2C | Vuelta a NG con operaciones WG pendientes, fallidas o de resultado incierto | Se conserva y se puede consultar la trazabilidad WG. Tras el cambio, las altas nuevas usan NG y no se despacha ninguna operación WG por NG. |
| E1-2D | Pedido WG creado por API y pedido histórico NG ya facturado | El primero admite consulta y operaciones WG por `externalId`. El segundo conserva su camino, la factura se localiza desde WG en el local y el backend no emite `POST /pedidos` para ese histórico. |
| E1-2D | Corte con un pedido NG pendiente y posterior drenaje | La verificación impide habilitar WG mientras quede un pendiente de pago NG. Con cero pendientes se permite el cambio explícito para nuevas altas. |
| E1-2D | Vuelta a NG con factura WG emitida y pedido WG abierto | La factura sigue visible en NG desde la base compartida. El pedido abierto conserva su camino y se gestiona en el local. |

Estas verificaciones corresponden a PRUEBA o a una copia aislada de la base.
La confirmación de WG actualiza la planificación de E1-2C/D y el procedimiento
de corte. La implementación y los valores operativos de E1-2A siguen vigentes.
