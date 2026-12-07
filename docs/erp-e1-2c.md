# E1-2C: bandeja de pedidos y cobros WG

## Alcance operativo

El checkout público sigue asignando NG y el arranque sigue rechazando
`WG_API_ACTIVA=true`. La API pública y los flujos NG conservan sus contratos.
El alta WG queda disponible como entrada interna para un pedido ya validado.
El webhook de NAVE consulta al proveedor como antes. Sólo para un pedido WG
persiste el resultado verificado antes de confirmar la recepción del webhook.
La acreditación de una transferencia WG se registra mediante el servicio
interno `registrarTransferencia`, con referencia, operación e importe
confirmados por el origen. En esta fase no se incorpora un endpoint ni se
interpreta la carga de un comprobante como acreditación.

Las notificaciones, cancelación y liberación WG y la sincronización general de
pedidos corresponden a E1-2D. La guía de [corte y vuelta a NG](./erp-e1-2a.md)
define los pedidos históricos, el cierre y los pagos fuera de término.

## Persistencia y recuperación

- Alta, cabecera e ítems se guardan en una transacción de `back`. La bandeja
  conserva el JSON original mapeado y una huella para detectar una misma clave
  con contenido distinto. El importe local se vuelve a leer para detectar una
  divergencia de precisión antes de confirmar la transacción.
- Cada cobro conserva el evento confirmado y, si los datos son suficientes,
  el cuerpo a enviar. La clave se hace única por operación WG y la referencia
  del pago se hace única por medio. El cuerpo enviado por NAVE se construye
  sólo con el resultado de la verificación y requiere identidad, importe ARS
  y medio verificables. Un importe discrepante, operación ausente o pago
  tardío se conserva en revisión. No se almacena el webhook crudo.
- Un cobro local puede estar en la bandeja antes de que WG acepte el alta.
  Permanece detrás de ella y de las operaciones anteriores sin resolver del
  mismo pedido. Cada reclamo utiliza un UPDATE condicionado, un token
  individual y un lease de 180 segundos medido por la base. Sólo el dueño de
  un lease vigente puede cerrar una operación o actualizar el pedido local.
  El HTTP se ejecuta fuera de las transacciones SQL.
- Si se pierde la respuesta o vence un lease, el worker consulta el pedido
  antes de decidir si corresponde reenviar exactamente el mismo POST. En
  altas, una reserva remota por sí sola no prueba que el contenido coincida.
  En cobros, si la consulta devuelve factura, importe coincidente, saldo cero
  y un cobro identificable, se puede confirmar el pedido local. La operación
  queda en revisión cuando la consulta no identifica la operación concreta,
  para permitir distinguir un cobro propio de uno registrado en el local.
- Con `404 pagoGuardado` se consulta la aplicación del pago sin volver a
  enviarlo. `sinPedidos` bloquea el despacho de esa operación. Un rechazo por
  pago tardío con `pagadoSinStock` queda en revisión para el local.
- Las fallas recuperables esperan de 15 segundos a 30 minutos, respetando
  `Retry-After`. Para `429` sin cabecera se esperan al menos 15 minutos.
  El máximo es 12 intentos por operación, incluidas consultas de recuperación.
  Los errores de configuración quedan bloqueados y los conflictos y rechazos
  de datos pasan a revisión. Los eventos WG no se derivan a NG.

## Despliegue y rollback

1. Verificar en una copia aislada la migración previa de `pedido.erp_camino`
   y aplicar manualmente
   [la migración nueva](../migrations/20261207_create_erp_outbox.sql) en
   `BACK_DB_NAME`. La aplicación tiene `synchronize: false`.
2. Desplegar con `WG_API_ACTIVA=false` y `WG_DESPACHO_ACTIVO=false`. El
   segundo flag habilita sólo el worker de operaciones ya aceptadas como WG.
   Antes de habilitarlo, verificar que la URL, el token y el ambiente de WG
   correspondan a las operaciones guardadas en esa base `back`.
   `WG_PAUSA=true` suspende nuevos despachos, aunque se siga persistiendo.
   La pausa no cambia el ERP de las altas. Una llamada ya enviada puede
   terminar, por lo que en un corte se debe verificar también el drenaje de
   leases y posibles respuestas pendientes.
3. Para volver atrás, detener el despacho en todas las instancias y
   conservar la tabla, claves y payloads. Revisar las operaciones con el
   local antes de retomar WG. Volver a una versión anterior sólo cuando la
   recepción de eventos WG quede cubierta por el procedimiento operativo.
   Un pedido WG abierto conserva su ruta y se resuelve en el local.

La inspección operativa puede hacerse por SQL sin exponer payloads:

```sql
SELECT o.id, o.external_id, o.tipo, o.estado, o.accion, o.intentos,
       o.depende_de, alta.estado AS estado_alta, o.proximo_intento,
       o.vence_lease, o.ultimo_http, o.ultimo_motivo
FROM erp_outbox o
LEFT JOIN erp_outbox alta ON alta.id = o.depende_de
WHERE o.estado <> 'COMPLETADA'
ORDER BY o.id;
```

Tras corregir un problema de configuración, reprogramar sólo la fila
bloqueada verificada. Conservar la clave, el payload y `accion`. Un resultado
ambiguo o un pago ya guardado nunca debe convertirse manualmente en un nuevo
cobro. El payload contiene datos operativos privados y requiere los mismos
controles de acceso y retención que la información de pedidos.

## Verificación pendiente con proveedores

Confirmar en PRUEBA el formato del importe e identificador de pedido en la
respuesta verificada de NAVE, el reconocimiento de `POST /cobro` sin fecha
explícita y si WG expone el identificador exacto de la operación en la
consulta. Cuando no hay evidencia, el servicio evita despachar o deja el
resultado para conciliación. Validar también que `pedido.total` tenga
precisión para centavos en la base de destino.

La suite de persistencia arranca MariaDB en loopback con un directorio
temporal y una credencial propia al configurar `ERP_OUTBOX_MARIADB_BIN` con
el directorio de los binarios de MariaDB para Windows. El servicio WG de la
prueba es un servidor HTTP local simulado.
