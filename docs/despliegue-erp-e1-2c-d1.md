# Despliegue manual E1-2C + D1, conservando checkout NG

Preparado el 09/12/2026. **Este documento no ejecuta el despliegue.** No habilita
WG, D2 ni el corte a ERP de sólo lectura. Las migraciones sólo se ejecutaron en
un servidor MySQL 8.0.43 descartable creado para los tests; ninguna base existente
fue utilizada. La API WG y NAVE reales no se consultaron.

## 1. Condiciones previas y alcance

El operador informó manualmente que en `we_tech_back` existe
`pedido.erp_camino ENUM('NG','WG') DEFAULT 'NG'`, que `pedido.total` es
`DECIMAL(10,2)` y que falta `erp_outbox`. Es información aportada, no una
inspección de producción por esta herramienta. Revalidarla en el destino antes
de escribir. No reaplicar migraciones de `erp_camino` ni cambiar `pedido.total`.

Revisar y aprobar el árbol completo de C+D1 y estas correcciones: hay cambios
locales sin commit y `git rev-parse HEAD` por sí solo **no identifica ese código**.
Registrar el identificador inmutable del artefacto aprobado, hash SHA-256,
versión de Node, dependencias del lockfile y versión anterior recuperable.
No desplegar sólo los tres archivos corregidos: se requieren entidades,
servicios, worker, configuración, guards y ambos esquemas compatibles.

Preparar un perfil privado `mysql --login-path=wetech-back-deploy` (o archivo
de opciones protegido equivalente), sin passwords en línea de comandos ni Git.
El perfil debe apuntar al servidor BACK aprobado. Confirmar por canal operativo
el host, puerto, identificador de servidor y esquema esperados; compararlos con
la consulta siguiente. Conectar no constituye autorización para migrar.

```powershell
mysql --login-path=wetech-back-deploy --database=we_tech_back
```

En esa sesión, sólo lectura:

```sql
SELECT @@hostname AS servidor, @@port AS puerto, @@version AS version,
       @@server_uuid AS servidor_uuid, DATABASE() AS esquema;
SHOW COLUMNS FROM pedido WHERE Field IN ('erp_camino', 'total');
SELECT COUNT(*) AS existe_outbox
FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_name = 'erp_outbox';
SELECT erp_camino, COUNT(*) AS cantidad FROM pedido GROUP BY erp_camino;
```

`@@server_uuid` es MySQL; para MariaDB sustituirlo por `@@server_id` y usar
además el inventario operativo del servidor. Si `erp_outbox` ya existe, detener
la creación y comparar `SHOW CREATE TABLE erp_outbox` y `SHOW INDEX` con ambas
migraciones. No ejecutar `DROP`, ni convertir la migración en un `IF NOT EXISTS`
que oculte diferencias. `synchronize` debe seguir desactivado.

## 2. Backup y ventana operativa

Coordinar una ventana corta: cerrar temporalmente el ingreso de nuevas compras
en el punto de entrada operativo, drenar solicitudes/transacciones y detener
todas las instancias y procesos del backend anterior antes de la instalación.
No introducir cambios de flags en caliente ni dejar workers de versiones mixtas.
Confirmar la política de reintentos/retención de NAVE para el intervalo sin
backend; si no garantiza recuperar notificaciones, detener el procedimiento.

Usar una ruta privada existente, fuera del repositorio y accesible sólo al
responsable. El backup contiene datos personales. Ejemplo PowerShell manual:

```powershell
$backupBack = 'D:\BackupsPrivados\we_tech_back-pre-c-d1.sql'
mysqldump --login-path=wetech-back-deploy --single-transaction --routines --events --triggers --hex-blob --no-tablespaces --set-gtid-purged=OFF --result-file="$backupBack" we_tech_back
if ($LASTEXITCODE -ne 0) { throw 'Backup fallido: detener despliegue' }
Get-Item -LiteralPath $backupBack | Select-Object Length, LastWriteTime
Get-FileHash -LiteralPath $backupBack -Algorithm SHA256
```

Adaptar la ruta antes de ejecutar. `--result-file` evita redirección/recodificación
de PowerShell y volcar datos en la consola. Usar cliente compatible con el
servidor; MariaDB puede requerir quitar `--set-gtid-purged`. No continuar sólo
porque existe un archivo: verificar el código de salida, guardar checksum y
ensayar restauración en **otra copia descartable autorizada**, nunca sobre la
base de trabajo. Confirmar InnoDB o cobertura de tablas no transaccionales;
`--single-transaction` no garantiza consistencia de éstas ni protege contra DDL
concurrente. La ventana debe impedir esos cambios.

## 3. Migraciones, exactamente en este orden

Requiere autorización operativa explícita sobre ese destino. Mantener parado el
backend. En la sesión MySQL ya verificada y con `DATABASE() = 'we_tech_back'`:

```sql
-- Sustituir por rutas ABSOLUTAS del paquete revisado en la máquina del cliente.
SOURCE C:/paquete-revisado/migrations/20261207_create_erp_outbox.sql;
SHOW WARNINGS;
SHOW COLUMNS FROM erp_outbox;
SHOW INDEX FROM erp_outbox;
SOURCE C:/paquete-revisado/migrations/20261209_outbox_revision_pagos.sql;
SHOW WARNINGS;
```

Comprobar cada paso antes del siguiente; no usar una ejecución batch que continúe
después de errores. C crea la tabla; D1 únicamente permite NULL en `pedido_id`
y `erp_camino`. Ambas sentencias DDL producen commits implícitos: **no quedan
protegidas por un `BEGIN`/`ROLLBACK`**. Si D1 falla después de C, conservar la
tabla, no arrancar el código nuevo y resolver la diferencia antes de reintentar.
Las migraciones no son idempotentes y no deben repetirse ciegamente.

## 4. Verificación SQL posterior (sólo lectura)

```sql
SELECT DATABASE() AS esquema, @@hostname AS servidor, @@port AS puerto;
SHOW CREATE TABLE erp_outbox;
SHOW FULL COLUMNS FROM erp_outbox;
SHOW INDEX FROM erp_outbox;
SHOW COLUMNS FROM pedido WHERE Field IN ('erp_camino', 'total');
SELECT erp_camino, tipo, estado, COUNT(*) AS cantidad
FROM erp_outbox GROUP BY erp_camino, tipo, estado;
SELECT COUNT(*) AS filas_incompatibles
FROM erp_outbox
WHERE (pedido_id IS NULL OR erp_camino IS NULL) AND estado <> 'REVISION';
```

Esperado: tabla InnoDB, 21 columnas; `payload`, `detalle`, `respuesta` LONGTEXT;
`pedido_id INT NULL`, `erp_camino VARCHAR(2) NULL`; claves `clave`, `clave_pago`
CHAR(64) ASCII/binarias, la segunda nullable; `external_id VARCHAR(64)` ASCII
binaria. Deben existir PRIMARY, UNIQUE `uq_erp_outbox_clave`, UNIQUE
`uq_erp_outbox_pago`, y normales `idx_erp_outbox_pendientes`,
`idx_erp_outbox_lease`, `idx_erp_outbox_pedido`, `idx_erp_outbox_dependencia`,
con las columnas y el orden de la migración C. D1 no debe modificar índices.
`pedido.erp_camino` y `pedido.total` deben conservar su definición anterior.
La tabla recién creada estará vacía; no insertar un pago artificial para probar
producción. Nunca imprimir `payload`, `detalle` o `respuesta` en evidencias.

## 5. Código y configuración inicial

Construir el paquete aprobado en el entorno de construcción:

```powershell
pnpm install --frozen-lockfile
pnpm build
Get-FileHash -LiteralPath 'RUTA_ABSOLUTA_DEL_ARTEFACTO_APROBADO' -Algorithm SHA256
```

Instalar ese artefacto por el procedimiento manual habitual, con la versión
anterior disponible y el backend detenido. El arranque productivo de este repo
es `node dist/src/main.js`; no ejecutar el modo dev ni `synchronize:true`.
Registrar la relación entre hash del paquete, revisión aprobada y destino de
cada instancia. Si el despliegue usa imagen, registrar también su digest e ID
de imagen del contenedor; un tag mutable o la fecha de un archivo no prueban
qué código está ejecutándose.

Confirmar estas seis variables en la configuración efectiva de **cada** proceso
(servicio, contenedor y supervisor), con valores explícitos:

```dotenv
WG_API_ACTIVA=false
WG_DESPACHO_ACTIVO=false
WG_PAUSA=false
WG_LECTURAS_ACTIVAS=false
TIENDA_MANTENIMIENTO=false
ERP_SOLO_LECTURA=false
```

Conservar el resto de la configuración NG ya operativa. No agregar credenciales
WG para esta instalación ni habilitar lecturas o despacho. `WG_API_ACTIVA=true`
sigue rechazado en el arranque D1. El checkout público mantiene NG. Estas
correcciones permiten ensayar transferencias WG internas con mocks, pero no
conectan el checkout a WG.

**Verificación incremental NG:** `WG_LECTURAS_ACTIVAS` todavía no es consultado
por el endpoint histórico ni por el cliente WG. El endpoint conserva el mismo
`READ_API_TOKEN` del GET habitual y no tiene llamadas automáticas, pero una
petición manual válida podría consultar WG si encuentra URL/token configurados.
Para esta instalación dejar `WG_API_URL` y `WG_API_TOKEN` ausentes en el proceso,
sin reinyectarlos por `.env` o launcher; si deben conservarse por otra razón,
bloquear explícitamente esa ruta en el punto de entrada antes de reabrir. No
interpretar los seis flags como una barrera global sobre el cliente interno.
La incorporación de una barrera de lecturas es pendiente antes de activación.

Confirmar también por consulta manual de sólo lectura que no hay pedidos locales
WG preexistentes en el destino. Un webhook de un pedido ya marcado WG puede
persistir un cobro aunque el worker esté apagado; eso no sucede en nuevos NG ni
en los cron con esta configuración. Si hay pedidos WG, detener el procedimiento
NG exclusivo y revisar esos casos, sin convertirlos a NG ni eliminarlos.

```sql
SELECT COUNT(*) AS pedidos_wg FROM pedido WHERE erp_camino = 'WG';
-- Sólo después de crear/verificar outbox:
SELECT COUNT(*) AS operaciones_wg FROM erp_outbox WHERE erp_camino = 'WG';
```

Para este primer despliegue se espera cero en ambos conteos. Ni esta revisión
ni la preparación del artefacto ejecutan dichas consultas sobre el destino.

Para inspeccionar sólo esos flags de un contenedor, si se usa Docker:

```powershell
$backendContainer = 'REEMPLAZAR_POR_CONTENEDOR_BACKEND'
$flagsD1 = @('WG_API_ACTIVA','WG_DESPACHO_ACTIVO','WG_PAUSA','WG_LECTURAS_ACTIVAS','TIENDA_MANTENIMIENTO','ERP_SOLO_LECTURA')
$containerInfo = docker inspect $backendContainer | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'No se pudo inspeccionar el backend' }
$containerInfo | Select-Object Id, Image
$containerInfo.Config.Env | Where-Object { ($_ -split '=', 2)[0] -in $flagsD1 }
```

No imprimir el JSON completo, `env`, `printenv` ni archivos `.env`. Esto verifica
la configuración del contenedor, no posibles overrides de un launcher o de
ConfigModule: revisar esos overrides y el arranque efectivo también. Si falta un
flag en la salida, no darlo por confirmado; dejarlo explícito en la definición
del despliegue. En un servicio sin Docker, revisar sólo las seis claves en su
configuración privada. Verificar todas las réplicas y tareas independientes.

## 6. Verificaciones NG y reapertura

Antes de reabrir, comprobar arranque sin errores de esquema/configuración,
autenticación y consultas de catálogo y pedidos existentes con el procedimiento
habitual. No abrir el endpoint histórico WG con los flags desactivados ni usar
las herramientas D0 durante este despliegue.

Después de reabrir, observar operaciones NG legítimas, sin generar compras,
pagos ni cancelaciones artificiales en producción. Confirmar con metadatos:

```sql
-- Acotar al rango temporal real de la ventana, usando la columna de fecha
-- vigente del esquema; no inventar una fecha de corte ni actualizar pedidos.
SELECT erp_camino, COUNT(*) AS cantidad FROM pedido GROUP BY erp_camino;
SELECT erp_camino, tipo, estado, COUNT(*) AS cantidad
FROM erp_outbox GROUP BY erp_camino, tipo, estado;
```

Comparar con el registro previo y una muestra autorizada en la interfaz: nuevos
pedidos NG; reserva de transferencia al crear; aprobar y conciliar transferencias
aprobadas sin volver a modificar disponible/comprometido; online, comprobante,
expiración y administración habituales. Las regresiones automatizadas locales
cubren estos caminos, pero no sustituyen observar el artefacto desplegado.
Verificar ausencia de llamadas WG y de nuevas ALTA/COBRO WG despachables; los
flags desactivados no garantizan por sí solos que otro proceso viejo esté parado.
No volcar logs con datos privados ni marcar resuelto un pago sólo por un HTTP 200.

## 7. Cuándo detener y cómo volver

Detener antes de avanzar si el destino no coincide, falta backup restaurable,
aparece una tabla inesperada, difieren índices/tipos, falla cualquier DDL,
hay versión o flags ambiguos, quedan procesos antiguos, no están garantizados
los reintentos del proveedor, o aparece una escritura/cobro WG no previsto.
Ante discrepancias de pagos/stock/comprobantes, conservar evidencias privadas y
requerir revisión humana; no reintentar cobros ni rearmar REVISION a mano.

Rollback de **esta instalación con NG**: cerrar ingreso, drenar, detener el
backend nuevo y evaluar compatibilidad de la versión previa con el esquema.
Conservar `erp_outbox` y su contenido; el cambio nullable es aditivo para los
consumidores anteriores, pero si ya se recibieron filas REVISION no se puede
retroceder a una versión que las ignore sin asegurar su recuperación humana y
la recepción de reintentos. Preferir conservar la versión compatible con el
despacho WG apagado hasta resolverlo. No lanzar SQL para volver a NOT NULL si
hay filas sin pedido. No hacer DROP ni restaurar todo el backup sobre compras
legítimas posteriores. Restaurar primero en otra copia autorizada y reconciliar
selectivamente con revisión y autorización separadas.

El rollback de código no revierte DDL ni operaciones ya confirmadas en ERP,
back, NAVE o WG. Tampoco vuelve atómicas las dos conexiones MySQL. En operaciones
mixtas NG puede haberse reservado stock/creado comprobante antes de un fallo de
back; activar un flag no revierte ese efecto. Para el corte futuro: drenar
peticiones, transacciones, cron y leases, detener versiones anteriores, retirar
permisos de escritura del usuario ERP (no `read_only` global), mantener permisos
back separados y conciliar operaciones en vuelo antes de reabrir.

**Pendiente obligatorio antes de D5:** diseño revisado de fecha/época persistida
de corte, clasificación de pedidos por camino/época y recuperación NG selectiva.
No quitar indiscriminadamente los bloqueos para procesar pagos/históricos del
período WG. Este documento no autoriza ni implementa ese rollback operativo.

## 8. Evidencia local y riesgos pendientes

La suite de integración crea un servidor propio (`--no-defaults`, loopback,
puerto efímero, datadir nuevo), comprueba hostname/puerto/datadir/versión y esquema
aleatorio inexistente antes de crear la base. No carga `.env`. Aplica C y D1 en
orden, comprueba tipos/índices/NULL, transacciones, UNIQUE concurrentes, reinicio,
worker y separación de permisos ERP/back. Los endpoints WG de esos tests son un
servidor HTTP mock local; **no son evidencia contractual real de WG**.

Resultados reales de esta corrección:

- Jest completo: **62 suites, 723 pruebas aprobadas, 0 fallos y 0 omitidas**.
  Incluye **27 pruebas de integración MySQL**; las otras 696 usan fixtures/mocks
  o controles locales, no prueban contratos de servicios externos reales.
- MySQL **8.0.43**: C y D1 ejecutadas en orden en esquemas nuevos de un servidor
  propio; 21 columnas, tipos e índices comprobados; NULL tras D1; REVISION sin
  pedido; bloqueo del worker; UNIQUE y carreras C/D1 con/sin operación estable;
  rollback transaccional ante fallo SQL; reinicio real; ERP sin permiso de
  escritura y back con persistencia legítima. Servidor cerrado y datos temporales
  eliminados al terminar. No se modificaron las migraciones para pasar los tests.
- `pnpm build` y TypeScript sin emisión: correctos.
- D0: **24 pruebas locales aprobadas**, transporte simulado, sin API WG.
- `git diff --check`: sin errores; Git avisa normalización LF/CRLF.
- Reporte local ignorado: `.tmp/d1-correcciones-final.json`. Una corrida anterior
  encontró un error de tipado en un mock nuevo; se corrigió y la corrida completa
  anterior se reemplazó por este resultado aprobado.
- No se ejecutó el e2e genérico que arranca AppModule con la configuración del
  entorno; se usaron las suites HTTP aisladas y no se arrancó el backend real.

Archivos de estas correcciones, además del D0/D1 local preexistente:

- Pagos: `src/pedido/pedido.service.ts`, `pedido.controller.ts`,
  `nave-payment-verification.ts`, `nave-payment-wg.mapper.ts` y
  `pedido.service.spec.ts`.
- Outbox: `src/erp/outbox/erp-outbox.service.ts`, `erp-outbox.entity.ts`,
  `pago-identidad.ts`, `erp-outbox-revision.spec.ts` y
  `erp-outbox.integration.spec.ts`.
- Pruebas del corte: `src/erp/erp-cutover.spec.ts`, `erp-write-http.spec.ts`
  y `test/support/disposable-mysql.ts` (fixture aislado sin credenciales externas).
- Documentación: `docs/erp-e1-2c.md`, `docs/erp-e1-2d1.md` y esta guía.
  Las migraciones C/D1 se revisaron y ejecutaron sólo en el fixture; no se
  cambiaron sus sentencias. No se cambiaron checkout, autenticación ni stock
  para corregir estos tres defectos; se conservan los cambios D1 previos.

Comando PowerShell para repetir exclusivamente esa integración en MySQL 8
descartable (no inicia la aplicación):

```powershell
$env:ERP_OUTBOX_MYSQL_BIN = 'C:\Program Files\MySQL\MySQL Server 8.0\bin'
$env:ERP_OUTBOX_MARIADB_BIN = ''
pnpm exec jest --runInBand --runTestsByPath src/erp/outbox/erp-outbox.integration.spec.ts
Remove-Item Env:ERP_OUTBOX_MYSQL_BIN, Env:ERP_OUTBOX_MARIADB_BIN
```

Para MariaDB, usar su instalación local aislable en `ERP_OUTBOX_MARIADB_BIN` y
dejar vacío `ERP_OUTBOX_MYSQL_BIN`; no pasar host ni credenciales existentes.
El helper usa `mysql_install_db.exe` y `mysqld.exe`. MariaDB no fue ejecutado en
esta revisión porque no se encontró un binario local disponible; no se instaló
ni descargó ninguno. La suite anterior de 16 casos queda incluida y ampliada
a 27 casos ejecutados con MySQL; eso no equivale a validar otro motor/versión.

| Gravedad | Riesgo y decisión |
| --- | --- |
| Alta antes de activar WG | No hay fixtures/validación real D0 contra WG ni prueba NAVE real de esquemas y reintentos. Resolver con pruebas autorizadas, sin activar WG ahora. |
| Alta antes de activar cobros WG | Un cambio de importe/identidad detectado con HTTP ya en vuelo conserva variante REVISION, pero no cancela la operación enviada. La finalización evita aprobar localmente si ve esa variante; una carrera posterior a confirmar requiere conciliación humana. No ampliar esta parte sin revisión de diseño; no declarar resuelto por mocks. |
| Alta antes del corte/D5 | Sin atomicidad distribuida ni marca persistida de corte; drenaje, permisos separados y diseño de rollback pendientes. No bloquea instalar con los seis flags false, sí impide dar por autorizado el corte. |
| Media | Eventos sin referencia ni operación son observaciones separadas, no pagos deduplicados ni conteos acreditados. Evita perder evidencia; requiere revisión y retención para soportar reintentos repetidos. |
| Media | El efecto de UNIQUE/DDL se comprobó en MySQL 8.0.43; repetir en la versión destino si difiere, especialmente MariaDB. |
| Media | Sin back/migraciones, no hay ACK del pago confirmado; verificar plazos y alertas del proveedor antes de una ventana. |

## 9. Checklist humano antes de deploy

- [ ] Revisión del código completo y de identidad/moneda/importe de pagos.
- [ ] Artefacto inmutable aprobado y versión anterior recuperable.
- [ ] Host/puerto/servidor/esquema revalidados y permisos acotados a back.
- [ ] Backup privado, checksum y restauración comprobada en copia separada.
- [ ] Ventana, drenaje y reintentos del proveedor coordinados.
- [ ] C seguida de D1, tipos/índices/NULL verificados, sin cambios a pedido/stock.
- [ ] Seis flags explícitamente false en todas las instancias; WG apagado.
- [ ] Arranque y consultas NG correctos; observación posterior acordada.
- [ ] Responsable y acceso privado a REVISION; prohibido rearmado automático.
- [ ] Riesgos residuales aceptados para instalación NG; corte/WG/D2 sin autorizar.
- [ ] Rollback del despliegue compatible con filas ya recibidas y DDL persistente.
