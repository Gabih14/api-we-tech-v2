# Cobro WG PRUEBA y conciliacion: ensayo aislado

Pruebas iniciadas el 19/12/2026; cierre del informe: 20/12/2026. Resultado: **PASS para adaptador y recorrido V5 con comunicaciones y persistencia simuladas**. No habilita una compra completa ni acredita contratos contra WG real. La aprobacion anterior V4+V5 sigue limitada al descartable ensayado.

## Alcance y fuentes

Se reutilizan `CobroFinancieroWgPort`, `CheckoutWgFinancieroService`, `CobroWg`, `WgApiClient` y los mapeadores D2.1. Fuentes internas: [persistencia V5](checkout-wg-v5-persistencia-financiera.md), [contratos D2.1](erp-e1-2d2-1-contratos.md), [outbox E1-2C](erp-e1-2c.md), [resultado conjunto V4+V5](checkout-wg-v4-v5-nave-sandbox.md).

Operaciones ya documentadas, relativas a `/api/servicio`:

- `GET /yo`.
- `GET /pedidos/tienda/:externalId`.
- `POST /pedidos/tienda/:externalId/cobro`, con el cuerpo existente `medio`, `importe` decimal textual, `operacion`, y los campos opcionales ya definidos `tarjeta` y `fecha`. V5 actualmente no agrega fecha.

No se invento un endpoint para consultar una operacion financiera, una firma ni campos de respuesta para atribuirla. El GET de pedido no recibe `operacion`.

## Archivos de esta entrega

| Archivo en `src/erp/checkout-wg/` | Funcion |
| --- | --- |
| `cobro-financiero-wg-prueba.adapter.ts` | Implementa el puerto existente usando un cliente inyectado. Cerrado por defecto y sin registro en Nest. |
| `cobro-financiero-wg-prueba.adapter.spec.ts` | Identidad, permisos, datos exactos, bloqueo de historicos y comunicaciones simuladas. |
| `conciliacion-cobro-wg.ts` | Evaluacion pura del pedido/documentos D2.1 frente a la identidad e importe locales V5. |
| `conciliacion-cobro-wg.spec.ts` | Facturas, saldo, parciales, credito, identificadores e importes exactos sin atribucion inventada. |
| `checkout-wg-financiero.service.spec.ts` | Ampliacion: servicio V5 + nuevo adaptador, ORM y transporte simulados. |

Este informe es el unico documento nuevo. No se modificaron el servicio financiero, sus entidades, las migraciones, el cliente HTTP existente, los modulos, flags ni el webhook NG en esta tarea. Los cambios locales anteriores permanecen separados y no se descartaron.

## Controles y recorrido

El adaptador nuevo requiere activacion explicita por constructor; todas las pruebas inyectan funciones Jest. No se instancia `WgApiClient` ni se carga un perfil privado. El proveedor instalado de `CobroFinancieroWgPort` sigue siendo `CobroFinancieroWgDeshabilitado`; Nave tambien permanece deshabilitado.

Antes de consultar/enviar exige `test-` seguido de 32 caracteres hexadecimales e identidad financiera de hasta 64 caracteres. Antes de cada recorrido verifica `/yo`: `nombre=tienda-prueba`, `origen=tienda`, permiso `pedidos`, reutilizando el control de V4 y la confirmacion documental de que esa llave solo existe en PRUEBA. Los permisos efectivos de `/cobro` deben confirmarse antes de habilitar el transporte real.

Antes del POST hace una lectura del mismo pedido: identidad discordante, respuesta invalida o historico nunca habilitan el envio. No exige una reserva todavia vigente para registrar dinero efectivamente recibido: los pagos tardios se conservan, sin reservar otra vez. Un 404 previo tampoco crea pedidos.

La copia del cuerpo conserva `externalId`, `operacion` e importe; no convierte dinero a `number`. La identidad no depende del numero de reintento. V5 conserva sus claves UNIQUE, correlacion con intento/preparacion/pedido y una sola outbox. El adaptador no agrega otra bandeja, cron, endpoint ni generador de identidades.

La transaccion de reclamo y el COMMIT final siguen perteneciendo a V5. Ante perdida del ACK final, el recibo token/hash permite reconocer lo ya confirmado. Si la finalizacion no pudo persistirse, el lease vencido obliga a GET, nunca a un segundo POST por timeout. Los errores sin respuesta utilizable se entregan como incertidumbre; sus mensajes no se propagan.

## Resultados de pruebas

Regresion ampliada: **14 suites / 425 pruebas aprobadas**, sin fallos ni omisiones. Incluye V4 HTTP, coordinador de pagos, persistencia financiera, verificador/lector Nave, outbox y regresiones NG de pedido, recuperacion y stock. No es la suite completa del repositorio.

Los tres archivos focalizados contienen **120 pruebas**: 68 nuevas en esta entrega y 52 financieras anteriores. TypeScript `--noEmit --incremental false`, ESLint de los cuatro archivos nuevos y `git diff --check` se verifican por separado. El primer lint encontro un acceso `any` en una asercion del mock; se tiparon sus argumentos, sin cambio de comportamiento.

| Caso simulado | Resultado persistido por V5 / comprobacion |
| --- | --- |
| 200 con pedido valido | `RECIBIDO_WG`, outbox `COMPLETADA` como recepcion del envio. `aplicadoConfirmado=false`; pedido local sin aprobar. |
| 200 vacio o de otro `externalId` | `INCIERTO_WG`, `V5_CONCILIAR`; posterior GET no habilita otro POST. |
| 404 con `detalle.pagoGuardado:true` | `GUARDADO_WG`, `V5_VERIFICAR`; siguiente intento consulta, sin reenviar. |
| 422 con `pagoGuardado:true` | Conserva recepcion y pasa a `REVISION`; no vuelve a enviar. |
| 422 con `pagadoSinStock:true` | Conserva fondos recibidos, `REVISION`; sin factura/aprobacion ni nueva reserva inferidas. |
| 423 | Mantiene pendiente; backoff y mismo cuerpo/operacion para el reintento. Contrato confirmado: WG no guardo nada. |
| 429 | Se ejercita la politica V5 existente: espera al menos 60 segundos, no reintenta antes y conserva identidad/cuerpo. Ver limitacion contractual debajo. |
| Timeout | `INCIERTO_WG`, consulta posterior; nunca presupone que el pago no se guardo. |
| 500, 502, 503 sin senal explicita, 504 | `INCIERTO_WG`, conciliacion sin repetir POST. |
| 503 `ocupado` / `sinBase` | La suite financiera anterior conserva el rechazo temporal y espera; no se cambio su clasificacion. |
| 16 avisos duplicados y 12 despachadores | Un registro financiero, una outbox, un POST; mismos intento, pedido, operacion y externalId. |
| ACK de COMMIT perdido al reclamar o finalizar | Recuperacion idempotente; un solo POST. |
| Caida de persistencia despues de HTTP | Queda `PROCESANDO`; al vencer lease, otra instancia del servicio consulta. |
| Cobro parcial/local, saldo cero y numero de cobro | No acreditan nuestra operacion ni aprueban el pedido. |
| Factura de igual o distinto importe | Comparacion exacta mediante BigInt, incluso fuera de `Number.MAX_SAFE_INTEGER`; nunca acredita moneda ni aplicacion. |
| Nota de credito y reemplazo | Se conservan como D2.1; no acreditan devolucion de dinero ni una factura vigente inventada. |
| Historico o identidad de otro pedido | Ningun POST; no convierte NG en WG ni crea un ALTA. |

**Limite de evidencia:** se ejecutaron pruebas locales Jest. El simulador ORM serializa transacciones y reproduce perdidas de ACK y rollback; estas nuevas pruebas no certifican locks/deadlocks InnoDB ni repiten el ensayo MySQL aprobado. No hubo conexiones a Docker, Alpine, MySQL, WG o Nave en esta tarea, ni SIGKILL/reinicios reales.

### Limites deliberados de conciliacion

`evaluarConciliacionCobroWg(registro.evidencia, respuestaGET)` devuelve una observacion interna con la operacion **local**, pedido/documentos mapeados y, cuando es representable, la coincidencia exacta del total de factura. Su salida siempre tiene `aplicadoConfirmado=false` y `autorizaReenvio=false`.

No es un recibo remoto, no modifica el registro financiero y no reemplaza la ultima evidencia durable por una consulta fallida. El control durable de reintentos/recepcion sigue siendo V5. Incluso si el POST obtiene 200 y completa su outbox de recepcion, **todavia falta conciliar la aplicacion**. No se agrego sincronizacion automatica ni una persistencia nueva de observaciones.

## Contratos externos pendientes antes de una compra completa

1. **Idempotencia WG de `/cobro`:** confirmar el alcance exacto de `operacion` (pedido, medio, empresa, llave), retencion, atomicidad y respuesta al repetir el mismo contenido o uno distinto. Confirmar que la identidad estable hexadecimal de 64 caracteres usada por V5 es aceptada y recuperable. Las pruebas solo garantizan nuestra identidad local, no una propiedad del servidor WG.
2. **Atribucion del pago:** se necesita un contrato documentado que relacione nuestra operacion con un cobro concreto, su importe y moneda, el pedido y su aplicacion. `cobro.numero` y saldo cero no alcanzan. No se supone un campo nuevo ni una ruta de consulta por operacion.
3. **Factura y reemplazos:** confirmar como obtener/identificar la factura vigente y vincular ese cobro a ella; documentar respuestas ante reemplazo, nota de credito, CAE pendiente, cobro parcial o cobros realizados en el local. No hay en este adaptador una ruta nueva de factura.
4. **Semantica y recuperacion:** validar respuestas completas reales 200, 404/422 con pago guardado y 422 pagado sin stock. Confirmar como reconocer la regularizacion posterior del pago guardado o sin stock y que evidencia permite cerrar la conciliacion. Las senales confirmadas de fondos nunca autorizan reenviar ni aprobar automaticamente.
5. **429 y 503:** confirmar que el rechazo habilitado para reenvio no guardo el cobro y su interaccion con idempotencia. La clasificacion V5 heredada permite reenviar 429 y 503 con `ocupado:true`/`sinBase:true`; este ensayo no prueba esa garantia remota. Ante falta de confirmacion, no habilitar ese despacho real. Precisar cuota frente a bloqueo de autenticacion y `Retry-After`.
6. **Formato y permisos:** confirmar importe textual en pesos/ARS (sin campo moneda nuevo), escala y redondeo de factura al centavo, valores de tarjeta, significado/formato de `fecha` si se usa y permisos efectivos de `/yo`, GET pedido y POST cobro para la llave de PRUEBA. No se cambia ARS por PES ni se convierte DOL automaticamente.
7. **Vida del entorno PRUEBA:** acordar ventana que no cruce la renovacion diaria de las 07:30. Un GET 404 despues de una renovacion no debe causar perdida del registro local ni reenvio automatico de dinero recibido. Confirmar conservacion de operaciones y datos para reconciliar el ensayo.
8. **Nave sandbox:** siguen pendientes credenciales/URLs/POS sandbox y contrato B2B verificable de autenticacion/entrega de avisos y consulta servidor a servidor, con correlacion inequívoca entre preparacion, pago, comercio/POS, importe y moneda. El cliente/lector basado en NG no acredita esos vinculos por si mismo; ver [reutilizacion Nave](nave-ng-reutilizacion-wg.md).
9. **Transferencia:** definir quien y mediante que fuente confiable acredita la operacion bancaria y sus identificadores estables. Un comprobante adjunto o una nota de credito no demuestra dinero acreditado/devuelto.

Antes de conectar el cliente real tambien faltan controles tecnicos locales de activacion: preservar `Retry-After` desde `WgApiError` hasta la planificacion V5 (el puerto actual transporta solo estado/cuerpo), acotar el tiempo total `/yo` + preconsulta + POST al lease de 30 segundos, y revisar los rechazos de configuracion antes de habilitar el proveedor. No se introdujeron variables de entorno ni se abrio un flag de activacion en esta entrega.

## Evidencias y reproduccion

Directorio privado local nuevo: `.tmp/wg-cobro-simulado-20261219-01/`. Contiene resultados Jest JSON/log, TypeScript, ESLint, resumen de casos y `SHA256SUMS.txt` con huellas de archivos fuente, este informe y evidencias. Son fixtures ficticios, no respuestas reales ni credenciales. No se incluyen en Git ni se modifican evidencias anteriores.

Comando focalizado, desde la raiz del backend, sin perfiles ni servicios externos:

```powershell
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/erp/checkout-wg/cobro-financiero-wg-prueba.adapter.spec.ts src/erp/checkout-wg/conciliacion-cobro-wg.spec.ts src/erp/checkout-wg/checkout-wg-financiero.service.spec.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/eslint/bin/eslint.js src/erp/checkout-wg/cobro-financiero-wg-prueba.adapter.ts src/erp/checkout-wg/conciliacion-cobro-wg.ts src/erp/checkout-wg/cobro-financiero-wg-prueba.adapter.spec.ts src/erp/checkout-wg/conciliacion-cobro-wg.spec.ts
git diff --check
```

No se realizaron migraciones, cambios de permisos, llamadas reales, reservas, cobros, modificaciones en produccion, commits, push ni deploy. El proximo paso externo es obtener los contratos 1-6 y los de verificacion Nave; despues correspondera una autorizacion independiente para conectar sandbox y efectuar una compra, no una activacion automatica.
