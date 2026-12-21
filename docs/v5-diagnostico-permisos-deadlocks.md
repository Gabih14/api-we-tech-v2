# V5 — permisos, deadlocks y repetición del primer grupo

18/12/2026. Inspección focalizada, sin GRANT, DDL, DELETE, migraciones, cambios de
código, nuevas pruebas concurrentes ni reinicios. No se conectó NG, WG ni Nave.
Se conservaron las evidencias anteriores y se agregaron lecturas de diagnóstico.

## 1. Permisos del servicio financiero

El contenedor, red y MySQL siguen siendo los aprobados en A/B/C. La consulta de
cuenta efectiva devolvió **`v5_test@%`**; `mysql.user` confirmó una sola cuenta
`v5_test`, con Host literal `%`. No confundir ese Host de cuenta con la IP efímera
del contenedor cliente, `172.19.0.3`, ni reemplazarlo por `localhost`.

Según el [manual MySQL 8.0, Locking Reads](https://dev.mysql.com/doc/refman/8.0/en/innodb-locking-reads.html),
`FOR UPDATE` requiere SELECT y uno de UPDATE, DELETE o LOCK TABLES. En cambio,
`FOR SHARE` requiere solo SELECT desde 8.0.22. La versión real 8.0.46 ya confirmó
la denegación de SELECT con cláusula bloqueante sobre pedido.

Inventario completo de acceso del `CheckoutWgFinancieroService`:

| Tabla                 | Operaciones del servicio actual                                 | Privilegios del servicio financiero aislado |
| --------------------- | --------------------------------------------------------------- | ------------------------------------------- |
| `checkout_wg_pago`    | SELECT bloqueante, INSERT y UPDATE de evidencia/estado/vínculos | SELECT, INSERT, UPDATE                      |
| `checkout_wg_intento` | SELECT bloqueante y UPDATE de estado/error/timestamp            | SELECT, UPDATE                              |
| `erp_outbox`          | SELECT bloqueante, INSERT y UPDATE de evento/lease/resultado    | SELECT, INSERT, UPDATE                      |
| `pedido`              | SELECT normal por externalId y SELECT bloqueante por PK         | SELECT + UPDATE para el FOR UPDATE actual   |

Referencias: `src/erp/checkout-wg/checkout-wg-financiero.service.ts`, líneas 59-90,
97-104, 127-160, 194-313 y 318-461. El reloj usa SELECT de funciones de sesión en
las líneas 521-530; BEGIN/COMMIT/ROLLBACK no requieren privilegios adicionales sobre
otras tablas. El servicio no emite INSERT, UPDATE ni DELETE de `pedido`: solo
bloquea/verifica sus filas y guarda las referencias en ledger/outbox.

El INSERT sobre intento que tiene `v5_test` lo necesita el preparador de fixtures
y, en una composición futura, V4 para crear intentos; no este servicio financiero
por sí solo. No retirarlo durante este diagnóstico ni confundirlo con un privilegio
necesario para registrar fondos en un intento ya existente.

**GRANT incremental propuesto, NO ejecutado**, conservando los SELECT actuales:

```sql
-- SOLO tras nueva autorización y comprobación de UUID/IDs del descartable.
GRANT UPDATE ON `we_tech_checkout_test`.`pedido` TO 'v5_test'@'%';
```

Es la ampliación mínima a nivel de tabla elegida entre las alternativas del manual
para conservar el código actual. No concede INSERT/DELETE, LOCK TABLES, DDL,
privilegios de schema/globales ni GRANT OPTION. No se afirma que UPDATE por columna
sea equivalente: no se probó esa variante ni se propone como solución confirmada.

**Límite de seguridad:** UPDATE permite modificar realmente la tabla, aunque el
servicio no lo haga. No existe un privilegio separado «FOR UPDATE sin escritura».
Si se exige que la cuenta siga siendo incapaz de escribir pedido, la alternativa
es evaluar `FOR SHARE` solo en esa lectura de pedido: puede impedir modificaciones
concurrentes sin que este servicio tenga que actualizarlo. Es un cambio de código
y de bloqueo que necesita revisión/pruebas; no está implementado ni validado aquí.

Para aislar la causa del primer fallo recomiendo primero evaluar el GRANT limitado
en el ensayo, manteniendo el servicio idéntico. No cambiar a la vez el algoritmo de
bloqueos y los permisos en esa medición.

### Usuario futuro de producción

Usar la matriz anterior para una cuenta financiera dedicada en la base back
autorizada. Si también crea intentos V4, agregar INSERT sobre intento. La identidad
y Host reales deberán acordarse con DBA; **no copiar automáticamente `%` a
producción**. No necesita acceso ERP/NG, stock, clientes, privilegios administrativos,
PROCESS, CONNECTION_ADMIN, SUPER ni permisos de migración. Las lecturas de InnoDB
de este diagnóstico se hicieron con la cuenta administrativa solo del descartable;
no forman parte de los permisos runtime.

## 2. Qué dicen los 24 deadlocks

Hechos confirmados por lecturas, sin reproducir concurrencia:

- `events_errors_summary_global_by_error`: 24 errores 1213 y 0 errores 1205.
- `INNODB_METRICS.lock_deadlocks`: 24.
- Se conserva la última traza, de 18/12/2026 03:44:03 del servidor. No hay trazas
  individuales disponibles para atribuir exactamente los otros 23 casos.
- Transacciones 1997 y 2002: ambas ejecutaban INSERT en `checkout_wg_pago`.
- Ambas retenían bloqueo S y esperaban X con intención de inserción sobre PRIMARY,
  espacio 6/página 4. Los cuatro registros de lock capturados son `supremum`.
- InnoDB eligió la transacción 2002 como víctima. Ese ciclo no muestra un bloqueo
  de pedido ni de outbox: ocurre antes, en la inserción financiera.

El [manual de locks de InnoDB](https://dev.mysql.com/doc/refman/8.0/en/innodb-locks-set.html)
describe cómo inserciones concurrentes de una misma clave pueden tomar bloqueos
compartidos al comprobar duplicados y bloquearse entre sí al revertirse una
inserción anterior. Es compatible con la traza obtenida.

**Causa probable:** varias solicitudes ven inicialmente ausente la identidad;
intentan INSERT del mismo registro; una transacción que consiguió insertar alcanza
el FOR UPDATE de pedido, recibe 1142 y revierte; las inserciones competidoras y los
reintentos inmediatos sufren el ciclo S/X. El rollback por permisos probablemente
disparó/amplificó la tormenta, pero no tenemos una secuencia completa que pruebe ese
origen para los 24 deadlocks.

El mecanismo es independiente del permiso: otro fallo que revierta una inserción
contendida puede producirlo. **No se ha probado** que corregir 1142 elimine toda
contención ni que el servicio falle igual con permisos correctos. La repetición
monogrupo propuesta sirve precisamente para distinguirlo.

La lectura global del servidor indica REPEATABLE-READ, pero el servicio declara
`READ COMMITTED` en cada transacción, línea 536. No se debe atribuir el resultado a
la configuración global. Los controles de duplicados/FK pueden seguir tomando
gap locks en READ COMMITTED según el
[manual de aislamiento](https://dev.mysql.com/doc/refman/8.0/en/innodb-transaction-isolation-levels.html).

### Orden de bloqueos visible en el código

| Camino                      | Orden explícito aproximado                                                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Registro normal             | Identidad financiera por operación/referencia → observación por ID → INSERT financiero → intento → pedido por PK → outbox → actualizar vínculos |
| Evidencia conflictiva       | Identidad financiera → INSERT de observación conflictiva → actualizar original → outbox original → intento → pedido → outbox de observación     |
| Recuperar                   | Observación financiera → intento → pedido → outbox                                                                                              |
| Reclamar/finalizar despacho | Observación financiera → outbox; llamada al puerto fuera de la transacción                                                                      |

Además existen locks implícitos de PK/UNIQUE/FK. El OR de operación/referencia puede
usar distintos accesos de índice: el orden exacto del motor no se deduce solo del
orden de propiedades de TypeORM. El camino conflictivo adelanta outbox respecto de
intento/pedido; es una asimetría real que merece normalización si aparecen ciclos
entre tablas. **No es la causa demostrada de la última traza**, que solo muestra
PRIMARY del ledger. No propongo reordenar bloqueos a ciegas para resolver 1142.

## 3. Reintentos e idempotencia

`transaccion()`, líneas 531-552: tres intentos totales, sin espera/jitter. Reintenta
cualquier excepción salvo BadRequest/NotFound; no distingue 1213, 1205, 1062, 1142
ni caída de conexión. Tras agotarlos devuelve 503 con `retryable:true` y pierde el
código interno original para el ejecutor.

El [manual de errores InnoDB](https://dev.mysql.com/doc/refman/8.0/en/innodb-error-handling.html)
indica rollback completo para 1213; 1205 revierte por defecto solo la sentencia.
El servidor tiene `innodb_rollback_on_timeout=0`. La implementación instalada de
TypeORM (`node_modules/typeorm/entity-manager/EntityManager.js`, `transaction`)
intenta ROLLBACK del conjunto ante la excepción y libera la conexión. Eso permite
repetir la unidad completa, no continuar después de un timeout en una transacción
que podría conservar otras escrituras.

La identidad financiera se calcula antes del bucle y se reutiliza; importe y
correlación forman parte del ID de observación. Los UNIQUE de operación/referencia
se conservan como defensa final. El token de claim también se genera fuera de su
transacción. No cambiar identidades entre reintentos ni repetir HTTP como parte de
la recuperación SQL. La fase fallida no alcanzó a validar esos invariantes nativos.

Correcciones propuestas, **no implementadas**:

1. No insistir tres veces ante 1142/1143 u otro fallo permanente conocido. Registrar
   errno/SQLSTATE/etapa y una identidad hash, sin SQL parametrizado ni payloads.
2. Para 1213/1205, rollback completo y reintento acotado con espera exponencial y
   jitter fuera de la transacción. No aumentar el límite ciegamente; medir primero
   la repetición con permisos correctos. Las caídas de COMMIT mantienen su camino
   de recuperación por la misma identidad; no confundirlas con un fallo definitivo.
3. Conservar tratamiento de 1062 mediante recarga/comparación en transacción nueva.
   No convertir cualquier duplicado en éxito sin comparar la evidencia.
4. Si persisten los ciclos entre caminos, fijar un orden común de bloqueos para
   todas las entradas. No reemplazar automáticamente INSERT por REPLACE/IGNORE ni
   por un upsert que pueda sobrescribir evidencia financiera.

Para la primera repetición recomiendo **no cambiar todavía el servicio**: despejar
el permiso y medir el mismo código separa mejor la causa. Las mejoras anteriores
requieren autorización de implementación antes de una validación de producción.

## 4. Estado residual y conservación

Intento confirmado por SELECT:

- ID: `d3f3e6b4-3471-482f-90b8-90d552883446`.
- externalId: `test-fin-v5-1`.
- Estado: `PAGO_PREPARADO`, total exacto `10001` centavos.
- `pago.operacion`: `00ca6cf7-df3e-44a7-ac4a-51b2bafe35e3`; es preparación, no la
  identidad de un cobro financiero acreditado.
- Cero registros financieros y cero eventos de outbox asociados.

**Conservarlo sin cambios.** No impide una prueba con otro externalId. Todos los
pedidos y los centinelas NG/V4 siguen teniendo los hashes originales de B.

Hay pedidos ficticios WG libres ya creados en B: `test-fin-v5-63` (pedido ID 64) y
`test-fin-v5-64` (pedido ID 65), sin intento asociado al momento de la lectura.
Propongo usar solo **`test-fin-v5-63`** para la repetición. Evita insertar/modificar
pedido y mantiene la correlación inequívoca con un pedido local existente. No
reutilizar el externalId ni las identidades de preparación/cobro del intento fallido.

Las evidencias originales no se borraron ni sobrescribieron. La última traza cruda
quedó privada en Alpine; se copió al workspace únicamente su resumen sanitizado,
estado residual, métricas y hashes.

## 5. Repetir únicamente el primer grupo — procedimiento propuesto

**No ejecutar ahora.** Requiere una nueva autorización para GRANT, una herramienta
monogrupo revisada y la creación de un intento ficticio nuevo. No ejecutar de nuevo
`exercise.cjs exercise`: arranca por `test-fin-v5-1`, colisiona con el residual y,
si pasara, seguiría con todo el ensayo.

Hay dos incompatibilidades concretas en las herramientas actuales:

- `common.cjs:229-259` exige SELECT exclusivo sobre pedido y rechazaría el nuevo
  `GRANT SELECT, UPDATE` que MySQL mostrará. El runner nuevo debe validar exactamente
  ese conjunto, nunca aceptar INSERT/DELETE/DDL sobre pedido ni relajar el resto.
- `exercise.cjs:258` usa Promise.all; ante el primer rechazo pasa a finally y cierra
  pools aunque puedan quedar tareas. El monogrupo debe esperar **allSettled** de los
  16 avisos y recién después reunir métricas/cerrar conexiones. No ocultar rechazos
  mediante reintentos del propio test.

Pasos exactos para la repetición futura:

1. Revisar y autorizar una herramienta **solo de registro concurrente**, sin importar
   la función main de `exercise.cjs`, sin `despachar`, sin workers y sin SIGKILL.
   Debe usar el servicio compilado actual sin modificaciones. El puerto real sigue
   deshabilitado. Preparar un artefacto/imagen nuevos con hashes y aprobación propios;
   no cambiar el manifest ni la imagen ya aprobados para C.
2. Mantener los IDs de contenedor/red/volumen, UUID, versión y límites de aislamiento.
   Revalidarlos antes del GRANT y antes de la ejecución. Guardar un nuevo directorio
   de evidencia, por ejemplo `repeticion-grupo1-r1`, sin sobrescribir C.
3. Leer `CURRENT_USER()`, cuentas/permisos y capturar contadores 1213/1205/1142,
   sentinelas y hash del intento residual como baseline. No resetear métricas.
4. Solo después de aprobación, DBA ejecuta el GRANT de la sección 1 en el servidor
   fijado por UUID. Comprobar SHOW GRANTS: pedido debe quedar SELECT/UPDATE; las otras
   tres tablas conservan sus permisos actuales. Probar una lectura FOR UPDATE en
   transacción que termina con ROLLBACK, sin UPDATE de datos.
5. Verificar nuevamente que externalId `test-fin-v5-63` sigue libre de intento,
   ledger y outbox; que corresponde al pedido ficticio WG 64 y sigue PENDIENTE.
   Si no está libre, detenerse: no limpiar ni elegir otro automáticamente.
6. Generar y guardar ANTES de lanzar avisos un JSON de entrada con un UUID nuevo de
   intento, UUID nuevo de preparación y operación/referencia financieras nuevas
   `test-...`, externalId fijo `test-fin-v5-63`, medio NAVE simulado, tarjeta crédito,
   moneda ARS e importe string `10001`. Guardar SHA-256. Crear únicamente el intento
   ficticio PAGO_PREPARADO en una transacción de preparación; no crear pedido ni
   llamar V3/V4/reserva/pagos. Su `pago.operacion` debe coincidir con preparación.
7. Dos DataSource/pools reales, ocho llamadas cada uno, 16 llamadas simultáneas a
   `registrarVerificado` con **la misma entrada**. Mantener los tres intentos internos
   del servicio para medir baseline; cero reenvíos adicionales desde el runner.
   Esperar los 16 resultados con allSettled; guardar estados, códigos sanitizados,
   tiempos e IDs devueltos. No finalizar pools mientras haya tareas.
8. Exigir 16 respuestas exitosas con un ID financiero y outbox comunes; un ledger y
   un COBRO para externalId 63; vínculo al intento nuevo y pedido 64; importe exacto
   `10001` / cuerpo `100.01`; operación/referencia iguales a la entrada; intento en
   REVISION con preparación original preservada. Ningún pedido aprobado, ningún
   dato de pedido modificado y ningún despacho HTTP ni simulado ejecutado.
9. Leer contadores al final y calcular diferencias respecto del baseline: **no**
   interpretar el total histórico 24 como deadlocks nuevos. Capturar última traza
   si aumentó 1213. Conservar los 16 resultados aunque uno falle; detenerse tras
   completar ese único grupo, sin pruebas de conflictos, estados HTTP o reinicios.
10. Comparar centinelas y residual con baseline, dejar todas las filas para revisión,
    generar SHA-256 y cerrar solo conexiones del runner. Si falla, no borrar ni
    repetir con las mismas identidades fuera del protocolo de idempotencia.

Criterio del monogrupo: un pago/evento durable para 16 avisos, 15 duplicados
absorbidos, cero 1142, cero huérfanos, ninguna aprobación ni cambio de pedido.
Si hay 1213 recuperados, informarlos; no exigir «cero deadlocks» para ocultar un
resultado válido, pero cualquier aviso fallido invalida el grupo y requiere revisión.

Un grupo aprobado no autoriza toda C. Como dejará evidencia durable, el runner
completo anterior tampoco debe ejecutarse después sin adaptación: exige ledger
globalmente vacío. Cualquier repetición posterior debe filtrar por namespace/runId
o usar otro entorno aprobado, sin borrar las evidencias actuales.

## Evidencia de esta inspección

Alpine: `/home/wetech/wetech-v5-financiero-prueba/evidence/diagnostico-permisos-deadlocks-20261218/`.
Archivos: `innodb-status.raw` privado, `deadlock-sanitizado.json`, `estado-residual.json`,
`cuentas-errores.tsv` y `diagnostico.sha256`. Índice verificado:
`4a48a31e8160d83bb0a9c164507500f52cdc17dae19dbbc129b63659d7ff228e`.

Copias sanitizadas locales: `.tmp/v5-diagnostico-permisos-deadlocks-20261218/`.
No se modificaron el servicio, las herramientas aprobadas, sus hashes, los permisos
ni los datos de las tablas. Esta entrega es diagnóstico/propuesta, no autorización
ni implementación del próximo ensayo.
