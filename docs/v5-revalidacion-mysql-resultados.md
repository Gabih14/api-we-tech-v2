# V5: revalidación financiera MySQL — 19/12/2026

**Dictamen: V5 APTO para la persistencia financiera aislada ensayada y para avanzar a la integración local de Nave sandbox.** Se resolvió el bloqueo de permisos y pasaron las pruebas nativas. No habilita compras, proveedores reales ni despliegue. **No se declara cerrada la fase C original completa**: su caída/reinicio del servidor MySQL no se ejecutó porque el pedido vigente prohíbe operaciones destructivas sobre contenedores. Sí se probaron caídas reales de procesos Node antes/después de COMMIT.

## Entorno y límites comprobados

Se leyó íntegramente la solicitud adjunta y la documentación V5 de persistencia, ensayo, permisos/deadlocks y repetición monogrupo. Se inspeccionaron los ejecutores originales sin volver a ejecutar prepare.cjs.

| Recurso | Identidad antes y después |
|---|---|
| MySQL descartable | mysql_wg_v5_descartable |
| Container ID | 8fb14d690fda0457a912e71f756019f96ae038e0b3397f0c7ebd2bbc4c8450d4 |
| UUID / versión | f8a42009-fa6d-11f1-af33-e68ee01c247e / 8.0.46 |
| Hostname / base | wg-v5-fin-test / we_tech_checkout_test |
| Red interna | wetech_v5_fin_test_net, dd93687407f88cde23ab9b814d101b62d697483da0e868e58ff64f70eb65562f |
| Volumen | wetech_v5_fin_test_data |
| Puertos publicados / reinicios | Ninguno / 0 |
| Node de ensayo | sha256:f7f0a3a2f851d26560bd381e810e12f099a5c20ff480d021b82a7bfe8cbc748f |
| Durabilidad | innodb_flush_log_at_trx_commit=1 |

La red tenía únicamente al MySQL antes y después de los ejecutores efímeros. Los ejecutores tuvieron un máximo de 1 CPU y 512 MiB, sistema raíz readonly, sin Docker socket, sin privilegios y sin puertos publicados. Solo se montaron el artefacto/overlay readonly, perfiles privados del descartable readonly y directorios nuevos de evidencia.

Producción siguió funcionando durante toda la observación:

- backend_prod: ID 85efcb537e6454ec57548ccedaf78fe7e85a2d62e2dbe4ee670961f47aa9d1ea.
- Imagen sha256:d3e9c65bbbbf2ee0b7065bf667e9168305c9006f07f66646402262f13bd23746.
- Estado running; mismo StartedAt 2026-12-19T21:46:34.083258427Z y RestartCount=0 antes/después.
- No se ejecutaron redeploy/restart, cambios de .env, flags, migraciones, GRANT, SQL productivo, llamadas WG/Nave ni modificaciones del checkout/webhook NG. La comprobación productiva fue de estado Docker, no una compra ni una prueba funcional HTTP real.

## Permisos y causa del bloqueo anterior

La cuenta efectiva es v5_test@%. Se confirmaron exactamente SELECT/UPDATE sobre pedido y SELECT/INSERT/UPDATE sobre las otras tres tablas. No hay permisos adicionales de esquema/globales, roles ni GRANT OPTION. Se comprobó SELECT id FROM pedido WHERE id=64 FOR UPDATE dentro de una transacción terminada con ROLLBACK, sin actualizar pedido.

La corrección de permisos ya había sido realizada por el operador. **Este ensayo no concedió ni retiró permisos**. El servicio financiero no actualiza pedido: su bloqueo necesita el privilegio adicional en esta versión de MySQL.

El fallo previo 1142 quedó eliminado en la repetición: delta 1142=0 y 1143=0. La hipótesis de que sus rollbacks amplificaban la contención es compatible con el resultado, pero no queda demostrada para cada uno de los 24 deadlocks anteriores. No existen trazas individuales para atribuir los 24.

## Adaptaciones exclusivas de herramientas

No se cambió CheckoutWgFinancieroService, su entidad, la migración, las tablas ni los contratos productivos.

El ejecutor original no podía repetirse directamente: rechazaba SELECT/UPDATE en pedido, exigía ledger global vacío y comenzaba por test-fin-v5-1, ocupado por el residual. También cerraba pools tras el primer rechazo de Promise.all.

1. Se utilizó el overlay monogrupo ya preparado para test-fin-v5-63: permisos exactos y allSettled de los 16 avisos antes de cerrar pools.
2. Para los casos restantes se creó scripts/v5-revalidacion con un paquete nuevo y manifiesto propio. Ejecuta el mismo JS financiero y metadata V4 del artefacto original, sin recompilar con la entidad V4 local más reciente.
3. El ensayo completo usa exclusivamente los namespaces inicialmente libres test-fin-v5-2..60; realmente creó los intentos 2..16. Preserva el residual 1, el grupo 63 y todos los registros previos mediante hashes.
4. Mantiene UNIQUE/FK/CHECK, rollback y todos los fallos originales. Reemplaza Promise.all por allSettled y captura errno/código/verbos SQL sin parámetros ni cuerpos.
5. Bloquea DDL, DELETE, escrituras sobre pedido, desactivación de restricciones y cambios globales. El entrypoint restart queda prohibido. Los SIGKILL afectan solo a dos procesos Node hijos de prueba, nunca a MySQL ni a contenedores existentes.

Errores de instrumentación resueltos: el transporte inicial de shell/CRLF se sustituyó por stdin UTF-8/LF; un primer comando Jest apuntó a checkout-wg-pago.spec.ts inexistente y se corrigió a checkout-wg-pago.service.spec.ts. No fueron fallos financieros. La revisión automática inicialmente tomó una prohibición anterior de concurrencia; se releyó la autorización actual (Fase 2, líneas 94–108) y se ejecutó el mismo comando tras su aceptación, sin eludir la revisión.

## Pruebas nativas y resultados

**17 grupos aprobados, 0 grupos funcionales fallidos:** un monogrupo y los 16 casos del ensayo ampliado.

| Grupo | Resultado |
|---|---|
| Monogrupo: 16 avisos, dos pools | 1 pago / 1 COBRO / 15 duplicados absorbidos; mismo intento, pedido y operación |
| Segundo evento: 16 avisos concurrentes | 1 pago y 1 evento con IDs comunes |
| UNIQUE, FK y CHECK reales | Se rechazaron duplicados, referencias inexistentes e importes/estados inválidos |
| Error después de outbox y antes del intento | Rollback completo; reentrega conserva un único evento |
| Lock nativo desde otro pool | Tres 1205 deliberados; no ACK ni filas parciales; reentrega correcta tras liberar el bloqueo |
| Fallo antes de COMMIT | Recuperación con identidad original, sin duplicación |
| ACK perdido después de COMMIT real | Reintento encuentra el registro existente |
| SIGKILL Node antes de COMMIT | Cierre de conexión revierte; reentrega conserva un único evento |
| SIGKILL Node después de COMMIT | Registro durable recuperado sin duplicar |
| Evidencia contradictoria repetida | Dos observaciones en revisión; no se despachan como dos cobros |
| Intento inicialmente faltante | Se conserva el pago y después se recupera el vínculo |
| Dos despachadores | Solo un envío mock en vuelo |
| 423 mock | Permanece pendiente y vuelve a enviar con la misma identidad |
| 404 pagoGuardado mock | Conserva recepción y consulta; no reenvía el cobro |
| 422 pagadoSinStock mock | Revisión, recepción conservada, sin aprobación automática |
| Respuesta ambigua mock | Conciliación posterior, sin repetir el envío |
| Fallo de COMMIT final/lease vencido | Recupera por consulta; un solo envío mock |

Los casos remotos usan fueraDeTermino y reservas ficticias vencidas. El HTTP de WG está simulado; las transacciones, locks, COMMIT, restricciones y caídas de procesos son reales. La pérdida de ACK se inyecta después de un COMMIT real: no se interceptaron paquetes de red.

Contadores, sin resetear el historial:

| Error | Antes | Después | Interpretación |
|---|---:|---:|---|
| 1213 / lock_deadlocks | 24 | 24 | 0 nuevos deadlocks |
| 1142 | 11 | 11 | 0 nuevos errores de permisos |
| 1143 | 0 | 0 | 0 |
| 1205 | 0 | 3 | Timeouts provocados por el caso de lock |
| 1062 | 0 | 9 | Duplicados de concurrencia y pruebas negativas UNIQUE; no filas financieras duplicadas |

Además se verificaron los rechazos esperados 1452 (FK) y 3819 (CHECK). No se alteraron datos para forzar un resultado exitoso.

Validaciones locales: **114 aserciones Jest aprobadas en cinco suites efectivamente ejecutadas** (financiero, coordinador, reserva V4, outbox cutover y revisión); **22 pruebas offline aprobadas** (19 de herramientas existentes y 3 nuevas de barreras/namespace); TypeScript, sintaxis Node e integridad/formato sin errores. El log de la primera invocación conserva el error ENOENT instrumental indicado; los dos archivos faltantes/adicionales se ejecutaron después correctamente. No se presenta ese ENOENT como una falla de aplicación.

## Estado final conservado

| Tabla | Antes | Después |
|---|---:|---:|
| pedido | 65 | 65, todas las filas idénticas |
| checkout_wg_intento | 2 | 18 |
| checkout_wg_pago | 0 | 17 |
| erp_outbox | 1 NG | 18: 1 NG original y 17 WG ficticios |

Hay 16 identidades económicas y una observación conflictiva adicional prevista. Cero duplicados indebidos, cero huérfanos y cero pedidos aprobados. El intento residual d3f3e6b4-3471-482f-90b8-90d552883446 continúa en PAGO_PREPARADO, sin pago/outbox asociados, con su hash intacto.

Ledger: 10 PENDIENTE_WG, 1 INCIERTO_WG, 1 GUARDADO_WG, 1 RECIBIDO_WG y 4 REVISION. Outbox WG: 12 pendientes, 4 en revisión y 1 completado por respuesta mock; ninguno queda PROCESANDO. Son resultados deliberados de los casos, no cobros reales pendientes de producción. Se conservan para revisión; no se limpiaron ni deben reclamarse por un worker real.

Centinelas NG/V4 y todos los pedidos coinciden con los hashes originales de B/C. Las tres dependencias conservan su definición; al comparar SHOW CREATE de outbox se normalizó únicamente su contador AUTO_INCREMENT al inicial 2, porque los INSERT legítimos lo avanzan. No se ejecutó DDL. Las tres UNIQUE, cuatro FK, tres CHECK y permisos finales siguen intactos.

## Comandos ejecutados y evidencias

En Alpine, todo dentro de:

`/home/wetech/wetech-v5-financiero-prueba/revalidacion-v5-20261219-7c6e10b4/`

Los comandos completos sin secretos están en commands/. Se ejecutaron mediante SSH wetech con la llave local existente; los perfiles privados nunca se copiaron ni imprimieron. Los entrypoints efectivos fueron:

```sh
# Inspección con Node inline: permisos actuales, identidad, hashes y FOR UPDATE/ROLLBACK.
# Grupo 1, artefacto original readonly + overlay separado:
node /probe/scripts/v5-grupo1/run.cjs run
# Casos restantes, paquete nuevo + servicio/metadata originales readonly:
node /probe/scripts/v5-revalidacion/exercise.cjs exercise
# Inspección final con Node inline: datos, restricciones, cuentas y evidencia.
```

Cada entrypoint se ejecutó mediante docker run efímero, con los montajes/flags completos registrados en commands/v5-retomar-*.sh. No ejecutar estos archivos como una repetición: los namespaces ya están ocupados y los guards detendrán el ensayo. No se ejecutó prepare ni restart.

- evidence/: inspección corregida, entrada ficticia, 16 avisos, métricas, validación monogrupo y hashes originales.
- evidence-completo/: baseline protegido, otros 16 avisos, métricas y los 16 casos.
- evidence-final/: integridad final y comparación de backend antes/después.
- EVIDENCE.sha256: 31 archivos sanitizados comprobados tanto en Alpine como después de descargarlos.
- Copia local: .tmp/v5-revalidacion-20261219-7c6e10b4/.

| Artefacto | SHA-256 |
|---|---|
| Original, sin cambios | 404713d9beafe187590469009ebeda72559a3a0a060c238e91744e382a3b8b32 |
| Manifest original, sin cambios | 81e1ac72be3cfb30cfd18a59b5f7b12b2bfeffc0cb342be04d23c6a0b96ef092 |
| Overlay monogrupo | b49737de15a4e5ad7391fbbcc5323d996c4e66d3a01b54fdb5160e3144c75594 |
| Paquete nuevo remaining.tgz | 521f4a7791f8d8b79e4f7f5baf4df803f2cf6b58f346a342b6ffc7b0ff67d764 |
| Manifest nuevo | ec1ec96a899941d0c32141ab5ead48d3f0b7ddbc3d3d79801c26a6c0d914bc32 |
| Índice EVIDENCE.sha256 | 2712c9515fe48b69f32098695bbfdaf5e36c9315a70eb330b8ffbac2bd4a1397 |
| evidence-sanitizada.tgz | 9761bfdeae0891a32907ed2cb4da733d46ccfdf917440decf935edf9602b7f56 |

Se verificaron íntegros todos los archivos de evidencia anteriores y el manifest original. Ningún archivo previo se sobrescribió. Archivos locales nuevos: scripts/v5-revalidacion/{common.cjs,policy.cjs,offline.test.cjs,pack.cjs} y este informe. exercise.cjs se genera dentro del paquete nuevo a partir del original con transformaciones verificadas. No se hicieron commits, push ni deploy.

## Qué falta para Nave sandbox y el recorrido completo

1. Validar conjuntamente el esquema V4/pedido local actual con V5: este ensayo usa la metadata V4 original, sin pedido_id en intento, de forma deliberada. No actualizó el MySQL preparado ni revalidó aquí las migraciones posteriores de pedido local. Acordar un ensayo integrado separado con los componentes actuales antes de conectar el recorrido completo.
2. Implementar el adaptador/verificador Nave sandbox y conectar su resultado verificado a registrarVerificado, preservando intento, externalId, preparación, operación y referencia. Un body de webhook y sus booleanos no son evidencia financiera confiable.
3. Obtener credenciales/POS de prueba y contrato de verificación/autenticación/reintento. Variables reconocidas: NAVE_AUTH_URL, CLIENT_ID, CLIENT_SECRET, NAVE_AUDIENCE, NAVE_POS_ID, NAVE_PAYMENT_URL, CALLBACK_URL y NAVE_PAYMENT_CHECK_ALLOWED_HOSTS. Callback HTTPS aislado con autenticación/titularidad y ACK solo tras persistencia confirmada; sin tocar el webhook NG.
4. Conectar el puerto de cobro WG real y la conciliación por operación estable. Confirmar atribución exacta a factura/cobro: saldo cero no basta y una nota de crédito no prueba devolución. Para WG se requieren WG_API_URL, WG_API_TOKEN y WG_CA_CERT privados de PRUEBA y autorización de operaciones específica.
5. Conservar adaptadores reales apagados hasta ensayar duplicados, expiraciones, pagos tardíos y transferencias con proveedores sandbox. No habilitar rutas públicas de pago ni compras WG como efecto de esta aprobación de persistencia.

Riesgos pendientes: los 16 avisos no prueban todas las cargas/órdenes de locks; el servicio conserva sus tres reintentos genéricos sin jitter y sigue siendo mejorable ante permisos permanentes. No se cambió esa política al no reproducirse el fallo con permisos correctos. Reinicio/crash del servidor MySQL, failover y pérdida de disco/energía no ensayados. La recepción/factura WG y los contratos Nave continúan simulados. Estos límites deben conservarse al comunicar el resultado: **persistencia aislada aprobada; checkout completo y fase C histórica completa no declarados aprobados**.
