# V5 financiero — autorización y ensayo MySQL 8.0.46

Estado: **herramientas preparadas; ensayo MySQL NO ejecutado**. No se ejecutaron
migraciones, conexiones a bases, Docker remoto, HTTP WG/Nave ni pagos. Las 79 pruebas
anteriores no se repiten y no se presentan como validación de InnoDB.

Preparación local terminada: cinco verificaciones estáticas nuevas aprobadas,
sintaxis de ejecutores correcta, compilación del paquete y 318 archivos con hashes
verificados. La metadata de las cuatro tablas se construyó en memoria, con 33
columnas de pedido y **sin inicializar una conexión**.

Paquete ya generado en `.tmp/v5-financiero-d93bffeb-a3d4-4f74-acec-df79dfd767eb.tgz`,
acompañado de su `.sha256`. SHA-256 del paquete:
`404713d9beafe187590469009ebeda72559a3a0a060c238e91744e382a3b8b32`.
SHA-256 de `INPUTS.sha256` dentro del paquete:
`81e1ac72be3cfb30cfd18a59b5f7b12b2bfeffc0cb342be04d23c6a0b96ef092`.
Los comandos de empaquetado permiten regenerarlo; un paquete nuevo tendrá otro
nombre/hash y necesita su propia constancia de aprobación. No se construyó ni se
ejecutó la imagen Docker, ni se probó todavía el SQL con el motor real.

## Alcance exacto

La migración `migrations/20261216_checkout_wg_pago.sql` contiene cinco sentencias de
guard y un `CREATE TABLE checkout_wg_pago`. No contiene DML ni ALTER de pedido,
outbox, stock o tablas NG. `ON DELETE RESTRICT` es una cláusula FK, no un DELETE.
No modifica `POST /pedido`, compras, flags ni adaptadores.

Tabla nueva: PK hash de observación, tres UNIQUE (operación, referencia, outbox),
cuatro FK RESTRICT (intento, pedido, outbox, conflicto), tres CHECK, evidencia JSON,
importe `DECIMAL(32,0)` conservado como string y timestamps enteros. Las referencias
pueden ser NULL hasta que exista una correspondencia verificable.

Sus guards exigen **MySQL 8.0.46**, base `we_tech_checkout_test`, UUID/hostname
aprobados, dependencias InnoDB compatibles y ausencia de la tabla financiera.
No relajar estos guards para usar otro destino. El DDL hace COMMIT implícito: ante
un fallo parcial detenerse, conservar evidencia y no continuar ni usar `--force`.

El bootstrap del ensayo prepara también sus dependencias en un servidor NUEVO:

1. DDL V4 original, sobre base vacía, sin ejecutar flujo/pruebas V3/V4.
2. Tabla `pedido` ficticia con las **33 columnas de la entidad actual**, sin las
   relaciones a módulos ajenos. No es una copia de datos NG ni prueba del esquema
   completo de producción.
3. DDL original de outbox y su revisión del 09/12, sobre la tabla ficticia nueva.
4. Fixtures inventados: un pedido/outbox NG y un intento V4 centinelas, más pedidos
   WG ficticios para correlación. No hay documentos, personas ni pagos reales.
5. Hash de DDL y datos de las tres tablas antes y después de aplicar exclusivamente
   V5. Deben coincidir exactamente.

Los ALTER del paso 3 pertenecen **a la preparación de dependencias descartables**,
no a la migración V5. No se permite ejecutar este bootstrap sobre el MySQL existente
de Alpine ni sobre una base con datos. Exige servidor sin esquemas de negocio.

## Destino propuesto, todavía no autorizado

| Recurso                        | Exclusivo de este ensayo                                            |
| ------------------------------ | ------------------------------------------------------------------- |
| Operador / host                | `wetech` en Alpine `192.168.10.100`                                 |
| Contenedor nuevo               | `mysql_wg_v5_descartable`                                           |
| Hostname MySQL                 | `wg-v5-fin-test`                                                    |
| Red nueva                      | `wetech_v5_fin_test_net`, bridge **internal**, sin servicios ajenos |
| Volumen nuevo                  | `wetech_v5_fin_test_data`                                           |
| Base dentro del servidor nuevo | `we_tech_checkout_test`                                             |
| Puertos publicados             | Ninguno                                                             |
| Cuenta de ejecución            | `v5_test`, permisos por tabla, sin DDL/DELETE/GRANT                 |

No reutilizar `mysql_wetech_prueba`, sus volúmenes o `wetech_wg_test_net`.
No tocar `backend_prod`, `mdz3dstore`, `we_tech_back` ni sus conexiones.
La coincidencia del nombre de base con el ensayo V4 anterior no significa compartir
servidor: este ensayo requiere **otro contenedor, volumen y UUID**.

Requisitos: Docker autorizado para recursos nuevos; imagen local `mysql:8.0.46`
verificada por ID/digest y Node 22 Alpine; espacio para un volumen descartable;
InnoDB con `innodb_flush_log_at_trx_commit=1`, hora UTC, JSON/CHECK/FK habilitados,
modo estricto y al menos 32 conexiones. No desactivar `foreign_key_checks`.
La construcción de herramientas usa el lockfile y puede necesitar acceso al registro
de paquetes. La ejecución tiene red interna únicamente, sin Docker socket ni puertos.
No necesita CA/token WG, credenciales Nave, Clerk o credenciales de producción.

## Archivos preparados

| Archivo                                        | Función                                                                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/v5-financiero-mysql/pack.cjs`         | Compila en un directorio nuevo `.tmp`, empaqueta solo entradas permitidas y genera `INPUTS.sha256` y `SOURCE.json`. No conecta a bases. |
| `scripts/v5-financiero-mysql/common.cjs`       | Destino fijo, flags cerrados, identidad, permisos, validación de hashes y evidencia privada.                                            |
| `scripts/v5-financiero-mysql/prepare.cjs`      | `inspect` de solo lectura SQL y `prepare` separado, con autorización explícita de DDL/fixtures.                                         |
| `scripts/v5-financiero-mysql/exercise.cjs`     | Servicio V5 real, SQL/COMMIT/locks reales y puertos financieros simulados. Fases ejercicio, crash y reinicio.                           |
| `scripts/v5-financiero-mysql/Dockerfile`       | Imagen de herramientas; no arranca Nest, AppModule, workers ni endpoints.                                                               |
| `scripts/v5-financiero-mysql/offline.test.cjs` | Cinco verificaciones estáticas nuevas; no carga MySQL ni ejecuta SQL.                                                                   |
| `migrations/20261216_checkout_wg_pago.sql`     | Migración original V5, sin cambios en esta preparación.                                                                                 |

Se empaquetan además package/lock, compilado y los tres SQL de dependencias citados.
No copiar `.env`, `.git`, perfiles, certificados, tokens, dumps ni node_modules de
Windows. El paquete no es un artefacto de despliegue de `backend_prod`.

## Autorizaciones: puntos de detención

**A — Recursos descartables.** Aprobar creación de los nombres nuevos de la tabla
anterior y credenciales exclusivamente ficticias. Todavía no autoriza migraciones.

Después de A: verificar ID/digest de imágenes, ID/labels del contenedor, red interna,
volumen nuevo, ausencia de puertos y UUID/version por socket dentro de ese contenedor.
Cotejar el hash del artefacto contra el equipo origen. Los nombres/puerto no bastan.

**B — Preparación y escritura del ensayo.** Con esos resultados y el hash de
`INPUTS.sha256`, aprobar expresamente el UUID, hostname, base y la secuencia de cuatro
migraciones/DDL descrita arriba, fixtures ficticios y permisos de `v5_test`.
El guard exige además inspección previa del mismo artefacto/UUID. No ejecutar
`prepare` mientras B esté pendiente.

**C — Ejercicio y caída del servidor descartable.** Autorizar escrituras de fixtures,
dos pools concurrentes, SIGKILL de procesos de ensayo y, después del ejercicio,
SIGKILL/reinicio **exclusivamente** del contenedor nuevo. No ejecutar C si falla B.
Los valores `V5_AUTORIZACION` son confirmaciones operativas del operador, no un
sustituto de estas aprobaciones ni una autenticación para producción.

Para aprobar B/C registrar: hash del paquete y manifest, commit/fuentes en SOURCE,
IDs de imágenes/contenedor/volumen, red y miembros, UUID/hostname/version, fecha,
operador y fases autorizadas. Ningún secreto debe incluirse en esa constancia.

## 1. Preparar paquete local, sin conexiones

Desde PowerShell en el repositorio, con dependencias locales existentes:

```powershell
$v5Pack = node scripts/v5-financiero-mysql/pack.cjs | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$v5Pack.output) { throw 'Paquete incompleto' }
$v5Archive = "$($v5Pack.output).tgz"
tar -czf $v5Archive -C $v5Pack.output .
if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear archivo' }
$v5ArchiveHash = (Get-FileHash $v5Archive -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$v5Archive.sha256", "$v5ArchiveHash  $([IO.Path]::GetFileName($v5Archive))`n", [Text.Encoding]::ASCII)
$v5Pack
Get-FileHash $v5Archive -Algorithm SHA256
```

Conservar el valor `manifestSha256` por separado. Transferir mediante SSH autorizado
el `.tgz` y su `.sha256` a un directorio privado **nuevo** de Alpine. No copiar el
repositorio entero ni reutilizar un directorio con evidencias anteriores.

## 2. Comandos Alpine previos a A: solo inventario

No ejecutados por el agente. Revisar salida antes del siguiente comando.

```sh
id
docker image inspect mysql:8.0.46 --format 'id={{.Id}} digests={{json .RepoDigests}}'
docker image inspect node:22-alpine --format 'id={{.Id}} digests={{json .RepoDigests}}'
docker container ls -a --filter name=mysql_wg_v5_descartable --format '{{.ID}} {{.Names}} {{.Status}}'
docker network ls --filter name=wetech_v5_fin_test_net --format '{{.ID}} {{.Name}}'
docker volume ls --filter name=wetech_v5_fin_test_data --format '{{.Name}}'
```

Los tres recursos propuestos deben estar ausentes. Si falta una imagen o algún
nombre ya existe, detenerse y acordar su preparación; no hacer pull, borrar o
reutilizar recursos automáticamente. No usar `docker inspect` sin formato.

## 3. Después de autorización A: paquete e imagen de herramientas

Sustituir únicamente el nombre del paquete por el recibido del origen:

```sh
set -eu
umask 077
export V5_DIR=/home/wetech/wetech-v5-financiero-prueba
# Debe ser un directorio nuevo, exclusivo de este ensayo.
test ! -e "$V5_DIR"
mkdir -m 700 "$V5_DIR"
```

Transferir ahora los dos archivos a ese directorio; luego:

```sh
cd "$V5_DIR"
export V5_ARCHIVE='REEMPLAZAR-POR-NOMBRE-RECIBIDO.tgz'
sha256sum -c "$V5_ARCHIVE.sha256"
# Comparar tambien el hash con el registrado en Windows antes de extraer.
tar -tzf "$V5_ARCHIVE"
mkdir -m 700 artifact private evidence
tar -xzf "$V5_ARCHIVE" -C artifact
(cd artifact && sha256sum -c INPUTS.sha256)
sha256sum artifact/INPUTS.sha256
docker build --pull=false -t wetech-v5-financiero:ensayo artifact
docker image inspect wetech-v5-financiero:ensayo --format '{{.Id}}'
```

Inspeccionar inventario antes de extraer y exigir que contenga únicamente los
archivos listados en esta guía. El ID de imagen y hash del manifest quedan en la
constancia de autorización B. La imagen instala dependencias congeladas; no ejecuta
migraciones ni ensayos durante el build.

Crear secretos nuevos sin imprimirlos ni introducirlos en argumentos:

```sh
docker run --rm -i --pull=never --network=none --read-only \
  --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt=no-new-privileges \
  --mount "type=bind,src=$V5_DIR/private,dst=/private" \
  --mount "type=bind,src=$V5_DIR/artifact/INPUTS.sha256,dst=/inputs,readonly" \
  wetech-v5-financiero:ensayo - <<'NODE'
const fs=require('node:fs'),crypto=require('node:crypto');
const password=crypto.randomBytes(32).toString('hex');
fs.writeFileSync('/private/mysql-init.env',`MYSQL_ROOT_PASSWORD=${password}\nMYSQL_ROOT_HOST=%\n`,{mode:0o600,flag:'wx'});
fs.writeFileSync('/private/root.json',JSON.stringify({user:'root',password,uuid:'PENDIENTE',hostname:'wg-v5-fin-test',manifestSha256:crypto.createHash('sha256').update(fs.readFileSync('/inputs')).digest('hex')}),{mode:0o600,flag:'wx'});
console.log('Secretos nuevos preparados; UUID pendiente.');
NODE
```

La contraseña de este servidor ficticio queda en su configuración Docker por usar
`--env-file`; no mostrar `Config.Env` ni exportar inspect completo. El directorio
privado y el archivo son 0700/0600. No archivarlos con las evidencias ni con Git.
Esta cuenta root no pertenece a ningún servidor preexistente.

Crear exclusivamente recursos nuevos; los comandos CREATE deben fallar si ya existen:

```sh
if docker container inspect mysql_wg_v5_descartable >/dev/null 2>&1; then exit 1; fi
if docker network inspect wetech_v5_fin_test_net >/dev/null 2>&1; then exit 1; fi
if docker volume inspect wetech_v5_fin_test_data >/dev/null 2>&1; then exit 1; fi
docker network create --internal --driver bridge --label wetech.test=v5-financiero wetech_v5_fin_test_net
docker volume create --label wetech.test=v5-financiero wetech_v5_fin_test_data
docker run -d --pull=never --name mysql_wg_v5_descartable --hostname wg-v5-fin-test \
  --label wetech.test=v5-financiero --network wetech_v5_fin_test_net \
  --env-file "$V5_DIR/private/mysql-init.env" \
  --mount type=volume,src=wetech_v5_fin_test_data,dst=/var/lib/mysql \
  mysql:8.0.46 --mysqlx=OFF --skip-log-bin --innodb-flush-log-at-trx-commit=1 --default-time-zone=+00:00
docker inspect --format 'id={{.Id}} image={{.Image}} hostname={{.Config.Hostname}} labels={{json .Config.Labels}} ports={{json .NetworkSettings.Ports}} mounts={{range .Mounts}}{{.Type}}:{{.Name}}:{{.Destination}} {{end}}' mysql_wg_v5_descartable
docker network inspect --format 'id={{.Id}} internal={{.Internal}} miembros={{range .Containers}}{{.Name}} {{end}}' wetech_v5_fin_test_net
docker volume inspect --format 'name={{.Name}} labels={{json .Labels}}' wetech_v5_fin_test_data
```

Esperado: hostname exacto, imagen aprobada, volumen exclusivo en `/var/lib/mysql`,
sin puertos publicados, red `internal=true` cuyo único miembro permanente es este
MySQL. No adjuntar esa red a backend_prod ni a otros contenedores.

Una vez listo MySQL, obtener identidad por socket dentro del contenedor ya cotejado:

```sh
docker exec -i mysql_wg_v5_descartable sh -s <<'SH'
set -eu
umask 077
profile=$(mktemp /tmp/v5-client.XXXXXX)
trap 'rm -f "$profile"' EXIT
printf '[client]\nuser=root\npassword=%s\n' "$MYSQL_ROOT_PASSWORD" > "$profile"
mysql --defaults-extra-file="$profile" --protocol=SOCKET --batch --skip-force --skip-reconnect \
  --execute="SELECT @@server_uuid uuid, @@hostname hostname, VERSION() version, @@innodb_flush_log_at_trx_commit flush_log; SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME NOT IN ('mysql','sys','information_schema','performance_schema');"
SH
```

Debe devolver 8.0.46, `wg-v5-fin-test`, flush=1 y cero esquemas de negocio. Si aún
está arrancando, detenerse y repetir solo esta consulta cuando esté listo. No mostrar
logs de inicialización ni contraseñas. Aprobar manualmente el UUID tras cotejar los
IDs físicos anteriores; no aceptar automáticamente cualquier respuesta remota.

```sh
export V5_EXPECTED_UUID='REEMPLAZAR-POR-UUID-COTEJADO'
docker run --rm -i --pull=never --network=none --read-only \
  --user "$(id -u):$(id -g)" -e V5_EXPECTED_UUID \
  --mount "type=bind,src=$V5_DIR/private,dst=/private" \
  wetech-v5-financiero:ensayo - <<'NODE'
const fs=require('node:fs'),assert=require('node:assert/strict');
const uuid=process.env.V5_EXPECTED_UUID;
assert.match(uuid,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
const c=JSON.parse(fs.readFileSync('/private/root.json','utf8')); assert.equal(c.uuid,'PENDIENTE');
c.uuid=uuid; fs.writeFileSync('/private/root.json',JSON.stringify(c),{mode:0o600});
console.log('Identidad esperada fijada.');
NODE
```

Ejecutar solo inspección SQL de lectura, no preparación:

```sh
docker run --rm --pull=never --read-only --network=wetech_v5_fin_test_net \
  --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt=no-new-privileges \
  --cpus=2 --memory=768m --pids-limit=64 \
  --mount "type=bind,src=$V5_DIR/private/root.json,dst=/run/private/root.json,readonly" \
  --mount "type=bind,src=$V5_DIR/evidence,dst=/evidence" \
  wetech-v5-financiero:ensayo scripts/v5-financiero-mysql/prepare.cjs inspect
(cd "$V5_DIR/evidence" && sha256sum -c inspeccion.json.sha256)
```

**DETENERSE AQUÍ para autorización B.** Entregar solo la salida sanitizada,
UUID/hostname, IDs Docker, hash del manifest y hash de inspección. No enviar perfiles.

## 4. Después de autorización B: DDL y fixtures descartables

```sh
docker run --rm --pull=never --read-only --network=wetech_v5_fin_test_net \
  --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt=no-new-privileges \
  --cpus=2 --memory=768m --pids-limit=64 \
  -e V5_AUTORIZACION=PREPARAR_V5_DESCARTABLE \
  --mount "type=bind,src=$V5_DIR/private,dst=/run/private" \
  --mount "type=bind,src=$V5_DIR/evidence,dst=/evidence" \
  wetech-v5-financiero:ensayo scripts/v5-financiero-mysql/prepare.cjs prepare
(cd "$V5_DIR/evidence" && sha256sum -c preparacion.json.sha256)
```

Esperado: guard correcto, cuatro tablas finales, tres UNIQUE/cuatro FK/tres CHECK
en ledger, dependencias idénticas antes/después de V5. El secreto `app.json` se crea
sin imprimirlo. Permisos runtime: SELECT sobre pedido; SELECT/INSERT/UPDATE sobre
intento, ledger y outbox; sin permisos de schema/globales, DDL, DELETE ni GRANT.

No repetir `prepare`: exige servidor inicialmente vacío y no sobrescribe perfiles.
Ante fallo, conservar el volumen y la evidencia; una nueva preparación exige otro
entorno aprobado. No ejecutar DROP ni limpieza automática para sortear guards.

**DETENERSE AQUÍ para autorización C**, revisando `preparacion.json` y su SHA.

## 5. Después de autorización C: ejercicio financiero nativo

```sh
docker run --rm --pull=never --read-only --network=wetech_v5_fin_test_net \
  --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt=no-new-privileges \
  --cpus=2 --memory=768m --pids-limit=64 \
  -e V5_AUTORIZACION=PROBAR_V5_DESCARTABLE \
  --mount "type=bind,src=$V5_DIR/private/app.json,dst=/run/private/app.json,readonly" \
  --mount "type=bind,src=$V5_DIR/evidence,dst=/evidence" \
  wetech-v5-financiero:ensayo scripts/v5-financiero-mysql/exercise.cjs exercise
(cd "$V5_DIR/evidence" && sha256sum -c ejercicio.json.sha256)
```

Matriz preparada, pendiente de ejecutar:

- 16 avisos simultáneos desde dos pools reales: un pago, un evento y vínculos exactos.
- Rechazo real de duplicados de operación/referencia/outbox, FK inexistentes y CHECK
  de importe/estado. Sin desactivar restricciones ni borrar filas para repetir.
- Error después de escribir outbox y antes de guardar intento: rollback completo;
  reentrega con identidad estable. La falla se inyecta, el rollback es InnoDB real.
- Timeout real `ER_LOCK_WAIT_TIMEOUT` reteniendo el intento desde otra conexión:
  no ACK, cero eventos parciales; reentrega cuando se libera el lock.
- Error antes de COMMIT y ACK perdido inyectado después de COMMIT real: idempotencia.
- SIGKILL real del proceso antes de COMMIT (rollback al cerrar conexión) y después
  de COMMIT (sin ACK de aplicación): reentrega desde el padre, un solo evento.
- Evidencia contradictoria: conserva ambas observaciones en revisión, sin otro cobro.
- Referencia a intento faltante: persiste en revisión y se vincula después sin duplicar.
- Dos despachadores simultáneos: uno adquiere, el otro no envía.
- 423 deja pendiente; 404 pagoGuardado verifica sin reenviar; 422 pagadoSinStock
  conserva recepción y exige revisión; respuesta ambigua pasa a conciliación.
- Pago tardío usa reserva ficticia vencida; no se crea otra reserva ni se toca stock.
- Falla de persistencia final tras respuesta simulada: queda PROCESANDO; lease
  vencido recupera por consulta, no vuelve a emitir el cobro.

No se espera el backoff de minutos: se adelantan **solo timestamps de filas ficticias
identificadas**. Los adaptadores son objetos locales, con contadores MOCK, no HTTP.
Se compara al final todo pedido ficticio y los centinelas NG/V4: deben seguir idénticos.

## 6. Caída y reinicio del MySQL nuevo, solo si C lo incluye

Tras ejercicio OK y SHA verificado, cotejar de nuevo el ID con la autorización:

```sh
test "$(docker inspect --format '{{index .Config.Labels "wetech.test"}}' mysql_wg_v5_descartable)" = v5-financiero
test "$(docker inspect --format '{{.Config.Hostname}}' mysql_wg_v5_descartable)" = wg-v5-fin-test
docker inspect --format 'id={{.Id}} image={{.Image}} mounts={{range .Mounts}}{{.Name}}:{{.Destination}} {{end}}' mysql_wg_v5_descartable
# Revisar ID y volumen contra la autorización C antes del siguiente comando.
docker kill --signal=KILL mysql_wg_v5_descartable
docker start mysql_wg_v5_descartable
```

Cuando acepte nuevamente la consulta por socket del paso 3, verificar mismo UUID,
versión/hostname y flush=1. No reiniciar ni detener otro contenedor. Después:

```sh
docker run --rm --pull=never --read-only --network=wetech_v5_fin_test_net \
  --user "$(id -u):$(id -g)" --cap-drop=ALL --security-opt=no-new-privileges \
  --cpus=2 --memory=768m --pids-limit=64 \
  -e V5_AUTORIZACION=PROBAR_V5_DESCARTABLE \
  -e V5_REINICIO_MYSQL=CONFIRMADO_CONTENEDOR_DESCARTABLE \
  --mount "type=bind,src=$V5_DIR/private/app.json,dst=/run/private/app.json,readonly" \
  --mount "type=bind,src=$V5_DIR/evidence,dst=/evidence" \
  wetech-v5-financiero:ensayo scripts/v5-financiero-mysql/exercise.cjs restart
(cd "$V5_DIR/evidence" && sha256sum -c reinicio.json.sha256)
```

El runner exige uptime compatible con un reinicio posterior al ejercicio, verifica
hash de todo ledger/outbox WG antes del replay, mismo UUID y las mismas identidades,
sin enviar cobros. No basta con crear otra instancia de JavaScript.

## Evidencias y aprobación del resultado

Cada fase produce JSON sanitizado con SHA-256 y creación exclusiva (`wx`): inspección,
preparación, ejercicio, reinicio o fallo. Los perfiles quedan fuera. `SOURCE.json`
vincula commit y hashes de fuentes, incluyendo cambios locales; INPUTS cubre todo
el artefacto. Registrar también los IDs Docker sanitizados en la constancia privada.

Para una comprobación final de archivos generados, sin imprimir sus contenidos:

```sh
(cd "$V5_DIR/evidence" && for f in *.json.sha256; do sha256sum -c "$f" || exit 1; done)
```

Considerar aprobado este ensayo solo con fases OK y hashes íntegros, cero eventos
huérfanos/duplicados indebidos, importes exactos, centinelas preservados y recuperación
tras el reinicio real. Ante cualquier fallo, no declarar V5 validada ni corregir
código productivo automáticamente: informar caso/código/evidencia para revisión.

Límites: la pérdida de ACK posterior a COMMIT es una inyección controlada; no se
afirma haber interceptado un paquete COMMIT en la red. SIGKILL del proceso y servidor
son caídas reales dentro del entorno descartable. Esto no prueba pérdida eléctrica
del host, fallas de disco, réplica/failover, contratos WG/Nave ni sandbox de pagos.
No habilita compras ni autoriza migrar producción. No hay limpieza destructiva,
despliegue, commit/push ni avance V6/V7 en este procedimiento.
