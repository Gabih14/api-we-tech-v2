# V4 + V5 actuales y preparación de Nave sandbox

19/12/2026. **Compatibilidad V4+V5: APTO en el esquema conjunto descartable ensayado. Checkout completo con proveedores: NO APTO todavía.** No se realizaron pagos/reservas externos, conexiones a bases productivas, commits, push o deploy. El webhook NG permanece sin cambios.

La inspección de Nave existente y la selección de componentes se presentan primero en [nave-ng-reutilizacion-wg.md](nave-ng-reutilizacion-wg.md). Después se implementaron y probaron las piezas aisladas que no necesitan credenciales ni contratos externos supuestos.

## Entorno nuevo, sin reutilizar el V5 anterior

| Recurso | Identidad |
|---|---|
| Contenedor | mysql_wg_v4_v5_descartable |
| ID | 5ff18133bf2bc875cd590ff46cac4e0a2da219ababdd21fa60bf1590a2e38188 |
| UUID / versión | 698e8f0b-fc13-11f1-9959-fe0ff61815a8 / MySQL 8.0.46 |
| Hostname / base | wg-v4-v5-test / we_tech_checkout_test |
| Red interna | wetech_wg_v4_v5_test_net |
| Network ID | da175fd7b3cd20effacd7f8d64902cc80a691d2e6aa70ced03309735831b99a3 |
| Volumen | wetech_wg_v4_v5_test_data |
| Imagen MySQL | sha256:6cd09145362dfe6831b14545de3d5fd6cc75c37cfd6ef8561429c1fc73518b39 |
| Imagen Node | sha256:f7f0a3a2f851d26560bd381e810e12f099a5c20ff480d021b82a7bfe8cbc748f |
| Límites | MySQL 0,5 CPU/512 MiB; ejecutor 0,5 CPU/384 MiB |
| Puertos / red al terminar | Ninguno publicado; solo MySQL en su red interna |

Se comprobaron nombres libres, imágenes inmutables y memoria disponible antes de crear recursos. UUID/hostname/versión se consultaron por socket antes del DDL. Todos los perfiles son nuevos, aleatorios y exclusivos del descartable; no se copiaron credenciales de backend_prod. No se agregó ningún miembro a las redes anteriores.

backend_prod conserva ID 85efcb537e6454ec57548ccedaf78fe7e85a2d62e2dbe4ee670961f47aa9d1ea, imagen sha256:d3e9c65bbbbf2ee0b7065bf667e9168305c9006f07f66646402262f13bd23746, estado running, arranque 2026-12-19T21:46:34.083258427Z y cero reinicios antes/después. Es comprobación Docker, no una compra real. No se leyeron valores del .env productivo.

## Compatibilidad de esquema

Se compilaron fuentes actuales, incluyendo pedido_id del intento, materialización del pedido y los componentes financieros, en lugar de reutilizar la metadata V4 antigua del primer ensayo V5.

Orden ejecutado SOLO en el servidor nuevo:

1. 20261212_create_checkout_wg_intento.sql en base vacía.
2. Tabla pedido ficticia a partir de sus columnas actuales, sin relaciones a módulos NG ajenos al ensayo.
3. 20261207_create_erp_outbox.sql y 20261209_outbox_revision_pagos.sql.
4. Centinelas sintéticos NG/V4; 20261216_checkout_wg_pago.sql y centinela financiero.
5. Guard negativo de UUID incorrecto, sin llegar al ALTER; después 20261218_checkout_wg_pedido_local.sql con la identidad correcta.

La migración financiera ya estaba instalada y referenciando pedido/intento al aplicar la del pedido local. Sus UNIQUE/FK/CHECK siguieron válidos. Se mantuvieron synchronize=false, migrationsRun=false, foreign_key_checks activo y permisos runtime sin DDL/DELETE.

**La afirmación literal «no cambia estructuras NG» no se cumple para la tabla compartida pedido.** La migración existente permite NULL en pedido.total, agrega total_wg_centavos DECIMAL(32,0) y el CHECK de representación por camino; también agrega pedido_id/UNIQUE/FK en intento. No se ocultó ni eliminó ese cambio: se comprobó compatibilidad de datos/comportamiento NG dentro del descartable. No modifica tablas ERP, filas NG existentes, outbox ni la estructura financiera. No se aplicó a una base productiva ni a los ensayos anteriores.

Los centinelas conservaron todos sus valores; las columnas nuevas quedaron NULL donde correspondía. NG permite sus totales enteros habituales y rechaza total=NULL bajo el CHECK. WG guarda total legado NULL y centavos exactos. Se probó esa actualización NG válida y el rechazo de la inválida en una transacción terminada con rollback.

No se creó una migración adicional para Nave: su diario mínimo usa el JSON pago del intento y la marca interna de revisión usa el JSON evidencia financiero.

La cuenta conjunta joint_test@% tiene SELECT/INSERT/UPDATE sobre las cuatro tablas: V4 necesita INSERT de pedido y V5 necesita UPDATE para su FOR UPDATE. No tiene DELETE, DDL, GRANT OPTION ni privilegios de esquema/globales. No copiar esta cuenta/host automáticamente a producción; se pueden separar las cuentas de materialización y finanzas.

## Hallazgos y correcciones

1. **Preparación sin pedido local:** el coordinador ahora consulta/verifica el vínculo antes de reclamar y antes de llamar al proveedor. Sin pedido materializado responde 409; no genera una intención.
2. **Identidad de cobro demasiado larga:** la primera implementación aislada combinaba prefijo, scope y pago y superaba el máximo 64 del cuerpo WG. Se corrigió a SHA-256 de la tupla interna NAVE_SANDBOX/comercio/POS/pago: 64 caracteres, estable e independiente del importe, preservando la detección de evidencia contradictoria. Los IDs originales permanecen en la observación del intento; no se reescribieron registros anteriores.
3. **Importe discrepante:** una etiqueta únicamente en el diario no bloqueaba la outbox. Se agregó revisionVerificacion='IMPORTE_NO_COINCIDE' al ingreso interno V5. El normalizador valida la marca; la transacción conserva fondos y deja ledger/outbox en REVISION con motivo importe_verificado_distinto_de_cotizacion. El comportamiento anterior sin esa marca, incluidos cobros parciales internos, se conserva. No es un campo Nave/WG inventado ni un DTO público.
4. **Incertidumbre y orden:** antes de consultar se conserva una observación mínima INCIERTO. Una respuesta atrasada pendiente/incierta no borra fondos ya verificados. La recuperación interna usa las referencias persistidas y exige el propietario, no un body de webhook guardado ni un ALTA nuevo.

El intento mantiene sus observaciones al conciliar la preparación. Se conservan solo IDs, estado interno, código, timestamp y vínculo financiero; no token, firma, encabezados, datos personales ni body remoto. Hay un máximo de 32 observaciones por intento: al superarlo falla sin ACK y exige revisión, sin borrar anteriores. Ese límite interno y el tratamiento de múltiples capturas deben revisarse al confirmar el contrato real.

## Qué se reutiliza de NG

- estadoVerificadoNave y mapNavePaymentToCobroInput se importan directamente, sin modificarlos.
- El protocolo de auth POST con client_id/client_secret/audience y el GET Bearer con User-Agent axios se reproduce en un cliente compartible para WG, sin instanciar PedidoService ni llamar su webhook.
- El lector usa campos ya reconocidos por NG: payment/status.name, external_payment_id, id, payment_code, transactions[].amount y auth_data.operation_id.
- Los importes solo se aceptan como decimal string y se convierten con BigInt; no se reutilizan Number/toFixed ni el conversor numérico legado para dinero WG.
- transfer_payment no se transforma automáticamente en tarjeta WG por la regla NG de débito. Se conserva como medio que necesita confirmación contractual.

El cliente no usa fetch global ni lee .env automáticamente: requiere un transporte inyectado y un perfil explícito. El transporte predeterminado está deshabilitado. Verifica HTTPS/origen autorizado, rechaza credenciales/fragmentos/puertos ajenos, no sigue redirects, aplica timeout y sanitiza errores. No se envió ninguna solicitud OAuth/consulta de pago real.

El lector devuelve comercioVerificado=false y preparacionVerificada=false: los campos que maneja NG no alcanzan para probar esos vínculos. Por eso **no está conectado automáticamente al ingreso de V5**. La adaptación de datos reales a la interfaz de confianza sigue bloqueada por el contrato B2B. Las pruebas conjuntas inyectan explícitamente un puerto autenticado SIMULADO.

CheckoutWgNaveSandboxModule no está importado por AppModule ni por el HTTP WG actual, no publica rutas ni registra cron. NaveSandboxDeshabilitado sigue siendo la implementación instalada por defecto. El webhook público NG no se movió, envolvió ni reemplazó.

## Pruebas y evidencias

**Versión aceptada: 13 casos MySQL aprobados.** Cotización V3 real con catálogo sintético, reserva y Nave simulados; locks/transacciones/constraints/persistencia InnoDB reales.

| Caso | Resultado |
|---|---|
| V3→V4, 16 confirmaciones desde dos pools | Un ALTA mock, un intento y un pedido local |
| 12 preparaciones concurrentes | Una preparación de pago |
| 16 notificaciones verificadas, dos pools | Un registro financiero y un COBRO con vínculos exactos; estado PENDIENTE_WG y cuerpo enviable |
| Pendiente después de aprobado | No degrada ni duplica la evidencia durable |
| Consulta con timeout | Observación durable; recuperación por propietario/referencia sin nueva reserva |
| Importe distinto | Fondos conservados, ledger/outbox REVISION y motivo específico |
| Pago tardío | Preparación original, fueraDeTermino=true, sin otra reserva ni aprobación automática |
| Comercio ajeno | No genera cobro; observación para revisión |
| Otro titular / referencia centinela | 404, sin asociación a NG |
| Reserva vencida | Sin pedido materializado ni preparación de pago |
| Reserva incierta | Consulta del mismo externalId, sin otro ALTA |
| Transferencia | Ingreso V5 separado, verificación bancaria simulada, sin llamar al lector Nave |
| Compatibilidad NG | Total válido permitido y NULL rechazado; rollback y centinelas intactos |

El caso positivo conservó **12101 centavos / 121,01 pesos**, sin cargar un total entero falso en el pedido WG. Se verificó que la operación del cuerpo de outbox mide 64 caracteres y coincide con la financiera. No se probó una factura WG real.

Validación local final: **365 pruebas Jest aprobadas en 13 suites**, incluidas regresiones NG, mapper Nave existente, V4, V5, outbox y componentes nuevos; **3 pruebas offline** de destino/alcance de migración; TypeScript, lint de los seis archivos nuevos de ejecución y git diff --check correctos. Las fuentes de los seis componentes centrales coinciden por SHA-256 con el artefacto MySQL aceptado. El lector HTTP reutilizado, agregado después sin cambiar esos componentes, tiene sus pruebas propias con mocks dentro de las 365.

Conservación de intentos anteriores del ensayo:

- R1 se detuvo por configuración heredada de mantenimiento antes de operar la reserva; se corrigió solo el fixture.
- R2 y la primera revisión de tipado pasaron sus aserciones iniciales, pero la auditoría de estados descubrió el ID largo y la falta de retención explícita del importe. **No se usaron esos resultados como aceptación del pago despachable.** Se reforzaron las aserciones y se creó el artefacto aceptado.
- No se borraron, alteraron ni reetiquetaron las filas anteriores para conseguir el resultado final; cada nueva tanda usó presupuestos/identidades ficticios nuevos y directorios nuevos.

Estado global final del nuevo servidor, incluyendo esas tandas y los centinelas: 25 pedidos, 28 intentos, 19 registros financieros y 19 eventos de outbox. Ledger: 7 PENDIENTE_WG y 12 REVISION; incluye resultados históricos del ensayo, no cobros reales. Cero duplicados indebidos, huérfanos, vínculos inconsistentes y aprobaciones automáticas. Cero deadlocks, 1142 o 1205 en este servidor; los 1062 recuperados corresponden a la concurrencia y el 3819 al CHECK negativo previsto.

Los 24 deadlocks históricos del V5 anterior no se confundieron con estos contadores nuevos. El contenedor V5 anterior sigue running con cero reinicios. Su índice 2712c9515fe48b69f32098695bbfdaf5e36c9315a70eb330b8ffbac2bd4a1397 y todos sus archivos de evidencia y manifest originales se verificaron íntegros. No se cerró su prueba histórica de reinicio.

Ubicación Alpine: `/home/wetech/wetech-v4-v5-prueba-20261219-a801c2f7/`. La aceptación está en evidence-accepted/resultados.json y sus evidencias de concurrencia; auditoría final en evidence-audit-accepted/audit.json. commands/ conserva los comandos completos sin secretos. No repetir los scripts sobre los mismos directorios/perfiles.

| Artefacto | SHA-256 |
|---|---|
| Paquete de código aceptado current-accepted.tgz | d7efc7516d74ac3c7b07e1ea0f3348eed2ac953fac18939bcae56050869a6702 |
| Manifest de ese código | 859dc045ecebd7d11794906c2950348b722d492ebe22364dd60bc37a6d3a7a75 |
| Índice de 46 evidencias sanitizadas | 0667ee5882b8d8437f7f06d398fa0d7a00214d4d6c7d6cbd35f82c0b1c9ef8d0 |
| Bundle evidence-sanitizada.tgz | 057ceb733b00031685b38bc64c271c145c1c208ddf1abc26caf24b9e827a12d6 |

Copia local verificada: `.tmp/wg-v4-v5-resultados-20261219-a801c2f7/`. No contiene los perfiles privados.

## Archivos de esta etapa

Nuevos: nave-sandbox.port.ts, nave-sandbox.adapter.ts, nave-verificacion.service.ts y su spec, nave-sandbox.module.ts, nave-ng-reader.ts, nave-consulta-cliente.ts y su spec, dentro de src/erp/checkout-wg; scripts/wg-v4-v5-mysql/{common,prepare,snapshot,exercise,pack,offline.test}.cjs; los dos informes de esta etapa.

Modificados: checkout-wg-pago.service.ts/spec (barrera de pedido materializado), checkout-wg-intento.service.ts y checkout-wg.types.ts (diario persistido), checkout-wg-financiero.entity.ts/service.ts/spec (marca interna y retención atómica). Los otros cambios WG ya pendientes en el worktree se conservaron. No hubo cambios en src/pedido, frontend ni SQL original de las migraciones, ni se creó otro ledger financiero.

## Bloqueantes y riesgos antes de una compra completa

1. Contrato oficial de autenticidad/registro/entrega del webhook; la ruta NG actual es pública y no tiene firma visible. No deducir una firma ni usar su ruta para el ingreso V5.
2. Consulta por identificadores después de timeout y vínculo inequívoco con la preparación. Hoy NG recibe payment_check_url; falta el mecanismo documentado de descubrimiento/persistencia y la prueba de comercio/POS del GET.
3. Identidad de captura frente a payment.id/payment_code/autorización, moneda, tipo de amount.value, múltiples transacciones/capturas y reversos. Los estados internos del puerto no se presentan como campos nuevos de Nave.
4. Adaptador real de preparación y transporte/mapper real de verificación; receptor WG autenticado y limitado en frecuencia, sin alterar el webhook NG. No hay ruta pública de pago WG actualmente.
5. Adaptador real CobroFinancieroWgPort y consulta para atribuir factura/cobro a la operación. Confirmar con WG el ID derivado de 64 caracteres y la referencia proveedor, sin cambiar la identidad entre reintentos.
6. Reservas/pagos/Nave/contratos WG reales, SKU autorizado y exactitud de factura todavía sin validar aquí. Saldo cero no prueba aplicación de nuestro cobro. Múltiples capturas, reembolsos y chargebacks no se modelan automáticamente como rechazo ni devolución.
7. Persistencia del diario y V5 son transacciones distintas, pero ACK=true solo retorna después del COMMIT financiero y el guardado final. Fallos posteriores al COMMIT requieren reentrega idempotente; ese comportamiento necesita acordarse con Nave antes de abrir el receptor. El historial se mantiene y no se degrada por eventos atrasados.
8. La política V5 de tres reintentos genéricos continúa; esta carga no prueba todos los órdenes de locks. No se reinició MySQL, no se ensayó failover/pérdida de disco ni se aprobó la fase C histórica completa.

## Pasos exactos para la primera compra WG PRUEBA

Este procedimiento tiene puntos bloqueados: **hoy no hay un comando de compra completa ejecutable**. No se inventan rutas de pago o de factura ausentes.

1. Resolver los contratos 1–3 anteriores y obtener credenciales/POS/audience exclusivamente sandbox y receptor HTTPS separado. Conservar secretos en backend; nunca Vite ni Git. Reusar los nombres conocidos NAVE_AUTH_URL, CLIENT_ID, CLIENT_SECRET, NAVE_AUDIENCE, NAVE_POS_ID, NAVE_PAYMENT_URL, CALLBACK_URL, NAVE_PAYMENT_CHECK_ALLOWED_HOSTS en el perfil aislado aprobado, sin leer los valores productivos.
2. Preparar la instancia completa de ensayo con sus dependencias reales de catálogo, tarifa y contexto de tienda, manteniendo bases nuevas/credenciales de prueba y sin cron NG conectado a producción. El servidor de cuatro tablas de este informe valida el núcleo, no sustituye todo el esquema de una instancia Nest completa.
3. Implementar/conectar los puertos reales de Nave en esa instancia y la recepción WG separada. El módulo actual sigue cerrado; no existe un flag que por sí solo complete esos adaptadores. No usar /pedido/nave-webhook ni /pedido/nave-webhook/test como sustituto.
4. Tras autorización específica de operaciones, validar /api/servicio/yo de WG PRUEBA con CA/token backend e identidad tienda-prueba. No se ejecutó ese GET en esta tarea. Registrar identidad, permisos y ventana de datos del ensayo.
5. En la instancia aislada, habilitar únicamente las lecturas/reservas autorizadas para probar: APP_ENV=test, ERP_SOLO_LECTURA=true, WG_LECTURAS_ACTIVAS=true, CHECKOUT_WG_HTTP_ACTIVO=true y CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=true; mantenimiento falso para ese recorrido. WG_API_ACTIVA y WG_DESPACHO_ACTIVO permanecen false. No aplicar esta configuración a producción.
6. Crear contexto de tienda con POST /tienda/contexto; usar cookie/Origin/X-Tienda-CSRF. Cotizar un SKU real aprobado en pesos con POST /checkout-wg/v1/cotizaciones. Para el primer caso reducir dependencias con retiro y sin cupón; preservar el total exacto devuelto.
7. Confirmar mediante POST /checkout-wg/v1/intentos con su Idempotency-Key y body versión 2 documentado. Conservar intentoId, externalId y pedidoId; exigir reserva remota confirmada/vigente y los mismos centavos. Incertidumbre usa :id/conciliar-reserva, jamás otro ALTA. Verificar los 15 minutos solicitados con la respuesta real de WG.
8. Mediante el futuro recorrido de pago autenticado, llamar al coordinador existente: solo prepara con reserva vigente y pedido local. Persistir referencia/operación antes de mostrar el enlace sandbox. No copiar duration_time=3000 sin confirmar unidad y vigencia con Nave. Timeout pasa a consulta de la misma preparación, no a un segundo POST.
9. Pagar únicamente con los medios/tarjetas de prueba autorizados. El retorno del navegador no confirma el cobro. El receptor separado autentica o trata el aviso según el contrato acordado, consulta servidor a servidor, valida comercio/POS/importe/moneda/IDs y entrega a V5 únicamente fondos verificados. ACK después de COMMIT; pendientes quedan persistidos para consulta.
10. Solo con autorización de envío de cobro y el puerto real implementado, despachar la misma identidad mediante WgApiClient.registrarCobro (ruta existente relativa pedidos/tienda/:externalId/cobro). 423 conserva pendiente; pagoGuardado no reenvía; pagadoSinStock exige revisión sin aprobar ni volver a reservar.
11. Consultar el pedido y los documentos con el contrato WG confirmado; atribuir nuestra operación al cobro y a la factura vigente y contrastar centavos, no solo saldo. No hay una ruta de factura nueva inventada aquí.
12. Repetir aviso duplicado, vencimiento, pago tardío y transferencia. La transferencia bancaria requiere verificación real por su canal autorizado; una imagen de comprobante o transfer_payment de Nave no acredita por sí sola una transferencia WG. Conservar referencias y evidencia sanitizada en cada caso.

Nada de esos pasos externos fue activado ni ejecutado. El próximo trabajo mínimo es completar el transporte y los vínculos de verificación a partir del protocolo NG ya identificado y del contrato B2B pendiente, antes de publicar rutas o generar una intención sandbox.
