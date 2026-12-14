# E1-2D2.2A — Proyección local WG en back

Preparado el 10/12/2026. Persistencia local sin consultas HTTP, endpoints, cron,
workers, despacho, aprobación/cancelación ni conexión al checkout. No se registra
la entidad ni el servicio en AppModule/PedidoModule: incorporar un consumidor
requiere una fase posterior y autorización. Los cambios D2.1 preexistentes se
conservan sin modificaciones.

## Diseño de tabla y relación

Tabla nueva `pedido_wg_proyeccion`, InnoDB, exclusivamente en back. Una fila por
`(pedido_id, fuente)`, con dos fuentes cerradas: `PEDIDO` y
`COMPROBANTE_VIGENTE`. Es una proyección lógica por pedido con observaciones
independientes de sus dos consultas, no una cola ni una segunda outbox.

La FK `pedido_id → pedido.id` RESTRICT garantiza identidad local inequívoca y
evita huérfanos/borrados accidentales. UNIQUE `(external_id, fuente)` impide que
dos padres proyectados reclamen la misma referencia remota para esa fuente.
El servicio rechaza un externalId WG duplicado en pedido antes de guardar;
no modifica ni deduplica esos pedidos automáticamente.

| Columnas | Propósito |
| --- | --- |
| pedido_id, fuente, external_id | Identidad local, origen de la observación y referencia exacta ASCII/binaria |
| secuencia, token | Generación persistida por fuente y UUID de intento; BIGINT UNSIGNED leído como texto |
| iniciada_en_ms, finalizada_en_ms | Instantes locales del intento, del reloj MySQL, epoch UTC en milisegundos |
| estado | Estado local de consulta: EN_CURSO / VALIDO / REVISION / ERROR; nunca un nuevo estado del pedido |
| observacion | Último mapeo D2.1 del intento vigente, incluso revisión o contrato inválido; sin cuerpo HTTP crudo |
| ultima_valida, valida_en_ms | Último mapeo D2.1 válido de esa fuente y su antigüedad propia |
| error, error_en_ms | Código permitido y HTTP opcional, separados de los datos válidos; sin mensajes/headers/tokens remotos |
| resultado_hash | SHA-256 del resultado normalizado para reconocer repetición y rechazar finalizaciones contradictorias |

Los payloads usan JSON nativo. Importes y números documentales se guardan como
texto según D2.1, sin DECIMAL(p,s) que imponga una escala todavía no confirmada,
sin FLOAT/DOUBLE ni conversiones Number. Se preservan ceros y precisión, y las
etiquetas AUSENTE, NULO, INVALIDO, NO_CONFIRMADO y VALIDO. Los contadores y tiempos
BIGINT también viajan como texto. La edad se calcula con BigInt, no con fechas
interpretadas en la zona horaria del host; se devuelve como milisegundos en texto.

`PEDIDO` conserva estado remoto, reserva/vencimiento textual, factura informada,
saldo, cobro observado, NC, reemplazaA, aDevolver y las incertidumbres D2.1.
`COMPROBANTE_VIGENTE` conserva original/vigente, numeroReusado y la incertidumbre
de pases. No se infiere una factura original desde la vigente ni desde una X
reutilizada. Una fuente no borra la otra ni cambia sus timestamps.

## Sólo WG: controles de integridad

El servicio comprueba el padre y su camino en cada inicio, publicación y lectura.
La migración agrega dos triggers sobre la tabla nueva: insert/update exigen padre
WG y externalId coincidente byte a byte, y prohíben reasignar la identidad.

Un tercer trigger, `pedido_wg_proyeccion_parent_bu`, actúa **sobre pedido**:
impide convertir WG a otro camino o cambiar externalId si ya hay proyección.
No actualiza filas ni altera columnas de pedido. No restringe las actualizaciones
de un NG ni los cambios legítimos de estado del padre. Usa lectura con lock
para ver proyecciones recién confirmadas incluso ante un snapshot anterior
REPEATABLE READ. Este guard forma parte explícita de la revisión de migración;
no es una promesa de que la FK por sí sola compruebe erp_camino.

Los históricos locales NG se rechazan sin insertar proyección ni cambiar su
camino. Si un padre local WG recibe remotamente caminoViejo:true, se conserva
como observación REVISION con HISTORICO_REMOTO, no como última válida WG.
No se actualiza pedido.estado, comprobantes locales, stock ni outbox.

## Orden, concurrencia e idempotencia

1. `iniciar(pedidoId, fuente)` bloquea brevemente la fila padre en back, valida
   identidad e incrementa la secuencia persistida de esa fuente. Devuelve
   `{pedidoId, fuente, secuencia, token}`. Debe llamarse **antes** de la eventual
   consulta futura, no cuando llegue la respuesta.
2. Un inicio nuevo invalida respuestas de todos los intentos anteriores de esa
   fuente. No elimina ultima_valida. Limpia la observación del intento anterior;
   conserva, con fecha propia, el error previo mientras el nuevo está EN_CURSO.
3. `registrarRespuesta` o `registrarError` adquieren el mismo lock padre y exigen
   secuencia/token vigentes. Una respuesta o error atrasado devuelve ATRASADA,
   sin tocar snapshot, errores ni tiempos del intento nuevo.
4. La primera finalización guarda atómicamente el resultado normalizado y su
   hash. Una repetición igual devuelve REPETIDA sin reescribir; otro contenido
   para el mismo intento falla y no sobrescribe. Comparación por contenido
   proyectado, no por mensajes privados ni campos descartados del HTTP.
5. No hay locks MySQL durante HTTP: el servicio **no hace HTTP**. El orden de
   locks es siempre padre y después proyección; funciona entre instancias y
   conexiones, sin mutex en memoria. Ambas fuentes sólo se serializan durante
   esas transacciones locales breves.

El orden es el de **inicio local**, no el de llegada, reloj del cliente ni
jerarquía inventada de estados WG. Si el intento nuevo falla, no se reactiva
uno viejo: queda ultima_valida del último intento válido ya aceptado. Una
repetición de polling excesivamente solapado podría postergar publicaciones;
la política de consultas/timeout queda para una fase posterior.

Sin versión/fecha autoritativa de WG esto no detecta una respuesta obsoleta de
una réplica/caché remota recibida por un intento local nuevo. No se agrega un
ranking recibido→facturado→cancelado que impediría correcciones legítimas de WG.

## Datos válidos, revisiones y errores

VALIDO significa exclusivamente que el mapeador D2.1 aceptó el contrato: no que
hubo una validación real WG, ni aprobación económica/fiscal. Sólo ese resultado
sin marca histórica remota reemplaza ultima_valida de la fuente.

Una REVISION conserva los campos representables y sus etiquetas de incertidumbre
en observacion, con error CONTRATO_EN_REVISION separado; ultima_valida permanece
intacta. Contrato sin identidad, HTTP fallido o error de red tampoco la reemplazan.
Un fallo HTTP no conserva su cuerpo; un error local admite sólo código cerrado
y HTTP válido. No hay fallback a un payload remoto crudo.

La antigüedad siempre se refiere a valida_en_ms, no a la hora de un error o de
un intento nuevo. Antes del primer resultado válido es null, no cero ni una
fecha inventada. No se deduce pago aplicado de saldo cero, ni reintegro de NC;
dineroDevuelto sigue NO_ACREDITADO_POR_ESTE_CONTRATO.

## Migración SQL manual propuesta

Archivo: `migrations/20261210_create_pedido_wg_proyeccion.sql`.
Requiere MySQL 8.0.16+ (CHECK aplicados), InnoDB y privilegios CREATE/TRIGGER.
Se revisó sobre MySQL 8.0.43. No se declara compatibilidad MariaDB.

Orden: esquema previo de pedido con erp_camino → C
`20261207_create_erp_outbox.sql` → D1
`20261209_outbox_revision_pagos.sql` → nueva proyección. La nueva migración no
modifica erp_outbox.tipo ni sus índices, ni las columnas de pedido.

Antes de una aplicación futura autorizada: verificar host/puerto/servidor/back,
backup restaurable, definición de pedido e inexistencia de tabla/triggers con
esos nombres. Ejecutar con cliente que entienda DELIMITER. Es DDL con commits
implícitos, no es idempotente y un fallo parcial exige inspección; no continuar
automáticamente ni usar IF NOT EXISTS para ocultar diferencias.

Después, comprobar SHOW CREATE TABLE, SHOW FULL COLUMNS, SHOW INDEX y
SHOW TRIGGERS. Son tres triggers y una tabla nueva. No se exige aplicar la
migración para que arranque el backend actual: no se importó este módulo en la
aplicación. En esta fase sólo se ejecuta en el servidor descartable de tests.
No preparar un DROP automático: borrar proyecciones perdería la última evidencia
válida. Una retirada futura debe revisar datos y quitar primero el guard del
padre antes de eliminar su tabla, mediante procedimiento autorizado separado.

## Pruebas y pendientes

La integración reutiliza `test/support/disposable-mysql.ts`: proceso propio con
--no-defaults, loopback/puerto efímero/datadir nuevo, verificación de host, puerto,
hostname, versión, datadir y esquema aleatorio antes de escribir. No carga .env.
Fixtures propios con identificadores test-..., sin datos reales. Ejecuta C, D1 y
la nueva migración; comprueba JSON exacto, FK/triggers, UNIQUE, columnas/índices
anteriores, concurrencia, rollback ante fallo SQL y reinicio real del servidor.

Pendientes de contrato: versión remota y orden entre fuentes; pertenencia de
documentos sin eco de pedido; estructuras NC/pases/aDevolver; moneda, fechas y
escala; evidencia de aplicación de cobros y devolución efectivamente realizada.
Esas incertidumbres siguen visibles en los DTO D2.1, sin habilitar automatización.
No hay historial ilimitado: se guarda el intento actual y el último válido por
fuente. Una bitácora completa/retención requiere otra decisión, no se simula aquí.

No se avanzó a D2.2B/D2.3 ni se hicieron commits, push, despliegues o migraciones
en bases existentes.

## Resultados ejecutados

- **15 pruebas unitarias nuevas** con back simulado, sin conexiones.
- **16 pruebas de integración nuevas aprobadas en MySQL 8.0.43 descartable**.
  C → D1 → proyección ejecutadas sólo en ese servidor propio. Incluyen 12
  inicios concurrentes entre dos instancias del servicio, finalizaciones
  repetidas concurrentes, padre con snapshot previo, reinicio real de MySQL,
  rollback SQL, precisión superior a Number.MAX_SAFE_INTEGER y fuentes separadas.
- Corrida completa: **65 suites y 840 pruebas aprobadas**, cero fallos.
  **27 pruebas de la suite antigua de integración outbox omitidas** al dejar
  vacíos sus binarios de test; su código no cambió. La compatibilidad de sus
  migraciones C/D1 se comprobó en la nueva integración, con columnas de pedido
  e índices de outbox comparados antes/después y tipo outbox VARCHAR(5) intacto.
- TypeScript sin emisión: correcto. No se ejecutó aplicación real ni conexiones
  existentes. No se validó MariaDB, contratos remotos ni respuestas WG reales.
- Reporte local ignorado: `.tmp/d2-2a-final.json` y `.tmp/d2-2a-final.log`.
  La primera integración detectó escala `.000` en el cálculo SQL de milisegundos;
  se corrigió convirtiendo primero a entero en SQL y la corrida final pasó.

Para repetir sólo esta fase en un proceso/terminal de tests, con MySQL 8 local
instalado (el binario inicia un servidor **nuevo**, no usa el servicio instalado):

```powershell
$env:WG_PROYECCION_MYSQL_BIN = 'C:\Program Files\MySQL\MySQL Server 8.0\bin'
pnpm exec jest --runInBand --runTestsByPath src/erp/proyeccion/pedido-wg-proyeccion.service.spec.ts src/erp/proyeccion/pedido-wg-proyeccion.integration.spec.ts
Remove-Item Env:WG_PROYECCION_MYSQL_BIN
```

El helper no acepta host/esquema/password externos: sólo directorio de binarios.
Al terminar se apaga su proceso y se elimina únicamente su datadir verificado.
