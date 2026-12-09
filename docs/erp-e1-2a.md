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
El procedimiento actualizado no admite altas diferidas durante mantenimiento.
Los pedidos existentes y sus pagos conservan el camino persistido. La pausa
del worker no cierra compras ni bloquea escrituras NG. D1 incorpora controles
independientes para ello: [TIENDA_MANTENIMIENTO y ERP_SOLO_LECTURA](erp-e1-2d1.md).

## E1-2C/D: compatibilidad confirmada por WG

- Los pedidos creados por la API de WG quedan vinculados a su `externalId`.
  Ese identificador se usa para consultar el pedido, registrar cobros,
  liberar reservas, cancelar y consultar comprobantes por la API.
- Según la confirmación de WG transmitida por Gabriel, la versión
  `20261207-1556` también consulta históricos mediante GET por `externalId`,
  con `caminoViejo:true`, factura vigente y saldo. Algunos históricos devuelven
  404 por falta de referencias recuperables. No se recrean: se usa la vista local.
  Conservan `erp_camino=NG`; cobro, cancelación, liberación y carga de comprobante
  no se automatizan sobre ellos. El local los resuelve en WG. No hay migración
  ni reenvío de históricos mediante `POST /pedidos`, aunque WG tolere ese POST.
- Esta capacidad está informada, no validada contra WG en D0. D1 conserva
  `caminoViejo` e incorpora una consulta histórica optativa sin mutaciones;
  los fixtures reales de WG siguen pendientes.

## E1-2C/D: procedimiento de corte y vuelta a NG

1. **Noche del 31/12/2026.** Cerrar compras y pagos nuevos. Catálogo visible,
   sin guardar pedidos para enviarlos después. Mensaje acordado:
   «Estamos en mantenimiento. Volvemos en 2027, recargados y con muchas mejoras.
   ¡Feliz año!». WG retira permisos de escritura ERP de la tienda. Detener también
   los intentos internos de escritura NG (crons, reservas y administración),
   conservando las escrituras legítimas en `back`. D1 implementa la protección
   mediante flags propios, no mediante `WG_PAUSA`. Ya no rige como condición
   la lista de migración/drenaje a cero ni el vencimiento especial de cuatro horas.
2. **01/01/2027.** WG limpia compromisos antiguos a las 08:05; el local cuenta
   existencias a las 09:00. La tienda no duplica esas operaciones ni libera
   automáticamente reservas NG. Aproximadamente 09:35, habilitación WG y compra
   pequeña de verificación con autorización; retirar mantenimiento sólo al aprobarla.
3. **Pago fuera de término.** Conservar evidencia verificada para resolución
   local como «pago sin pedido» cuando corresponda, sin reabrir ni reenviar
   históricos ni iniciar otro cobro. La persistencia general de eventos tardíos
   NG/sin pedido se incorpora en D1 mediante la outbox en REVISION, sin despacho
   ni aprobación, y requiere la migración nullable D1 antes de habilitar el corte.
4. **Vuelta a NG por falla grave, autorizada por Federico.** El cambio de camino aplica a pedidos nuevos.
   Las facturas emitidas por WG siguen visibles desde NG en la misma base.
   Los pedidos WG abiertos se resuelven en el local y conservan su marca WG.
   E1-2C debe permitir identificar las operaciones WG pendientes, fallidas o
   con resultado incierto por `externalId`, tipo, estado y referencia de pago
   cuando exista. Se mantienen para revisión y conciliación con el local,
   sin derivación, recreación ni cobro automáticos por NG. Tras retirar permisos
   ERP no basta apagar `WG_API_ACTIVA`: se requiere restauración autorizada de
   permisos y habilitación operativa de NG. Hoy `WG_API_ACTIVA=true` sigue
   rechazado y el checkout siempre asigna NG: habilitar WG requiere completar D3.

## Pruebas de aceptación previstas para E1-2C/D

| Fase | Escenario | Resultado esperado |
| --- | --- | --- |
| E1-2D1 | Pago tardío NG/sin pedido durante mantenimiento | Evidencia verificada en REVISION sin escrituras ERP ni reapertura. Implementado con mocks; pendiente migración D1 y validación persistente autorizada. |
| E1-2C | Vuelta a NG con operaciones WG pendientes, fallidas o de resultado incierto | Se conserva y se puede consultar la trazabilidad WG. Tras el cambio, las altas nuevas usan NG y no se despacha ninguna operación WG por NG. |
| E1-2D | Pedido WG creado por API y pedido histórico NG ya facturado | El primero admite consulta y operaciones WG por `externalId`. El segundo conserva su camino, la factura se localiza desde WG en el local y el backend no emite `POST /pedidos` para ese histórico. |
| E1-2D | Cierre de compras con pedidos NG previos | No se migran ni liberan automáticamente; consultas históricas y resolución local. No se crean pedidos durante mantenimiento. |
| E1-2D | Vuelta a NG con factura WG emitida y pedido WG abierto | La factura sigue visible en NG desde la base compartida. El pedido abierto conserva su camino y se gestiona en el local. |

Estas verificaciones corresponden a PRUEBA o a una copia aislada de la base.
La confirmación de WG actualiza la planificación de E1-2C/D y el procedimiento
de corte. La implementación y los valores operativos de E1-2A siguen vigentes.

Preparación y contratos pendientes: [D0](erp-e1-2d-d0.md).
