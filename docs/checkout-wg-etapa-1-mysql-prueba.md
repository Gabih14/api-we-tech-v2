# Ensayo manual del intento de checkout en Alpine / MySQL 8.0.46

Estado: **smoke integrado ejecutado contra MySQL 8.0.46 aislado; matriz ampliada pendiente**.
No es un despliegue del backend.
Ver [diseño y límites](checkout-wg-etapa-1-intentos.md).

Actualización operativa del 14/12/2026: se compiló con `npm run build` usando las
dependencias locales y se generó un artefacto nuevo de 929 entradas. El inventario
contiene package/lock, `dist`, verificador, Dockerfile y la migración; no contiene
`.env`, `.git`, `node_modules`, perfiles, claves ni `checkout.json`. El archivo y su
manifiesto se copiaron a
`/home/wetech/wetech-checkout-prueba/preparado-20261214-v4/` y el SHA256 verificó OK.
La preparación inicial no ejecutó la migración.

Ejecución autorizada posterior del 14/12/2026:

- Se verificaron volumen exclusivo, red Docker interna `172.18.0.0/16`, cero puertos
  publicados, sin privilegios y secreto de prueba montado readonly. No se tocaron
  `mdz3dstore_test`, `we_tech_back_test`, producción, WG ni pagos reales.
- MySQL confirmó versión `8.0.46`, UUID
  `1e570ef1-f5a5-11f1-a665-01197915feb9` y hostname `005449354c8a`, aprobados por
  el operador. El esquema y usuario objetivo no existían antes del ensayo.
- Se creó exclusivamente `we_tech_checkout_test`, se ejecutó una vez la migración
  con sus guardas de identidad y se verificó una tabla InnoDB vacía, dos UNIQUE,
  tres CHECK, JSON y `DECIMAL(32,0)`.
- La cuenta `checkout_test` quedó limitada a `172.18.0.0/255.255.0.0`, con solamente
  `SELECT`, `INSERT` y `UPDATE` sobre `checkout_wg_intento`; sin privilegios globales,
  de schema, DELETE, DDL, GRANT OPTION ni acceso desde cualquier host.
- La imagen del verificador quedó identificada como
  `sha256:1098ab95eb4e22fe44736e0f6de0cc4fcdc3eff462a75ff7d578aa2b9c6b9ad9`.
  `exercise` y `restart` terminaron OK: concurrencia, UNIQUE, titularidad, precisión
  superior a 2^53, rollback, estados, replay y recuperación entre procesos.
- La comprobación agregada final encontró dos filas ficticias únicas, cero prefijos
  fuera de `test-`, cero JSON inválidos y los estados esperados. Reserva WG y pago
  fueron simulados; no hubo HTTP WG ni dinero real.
- Evidencias y manifiestos privados quedaron bajo el directorio del ensayo y
  verificaron OK. El perfil DBA temporal fue eliminado, no quedaron contenedores
  verificadores y `mysql_wetech_prueba` terminó detenido, sin puertos publicados.

Este resultado aprueba el smoke nativo descrito en las secciones 1-5. No aprueba
todavía la matriz ampliada de guards negativos, CHECK/límites, deadlocks, timeouts,
pérdidas de conexión y caídas de proceso enumerada al final de esta guía.

## Aislamiento y requisitos

Servidor autorizado para el ensayo: Alpine `192.168.10.100`; contenedor existente
`mysql_wetech_prueba`, red interna `wetech_wg_test_net`, MySQL 8.0.46 sin puertos publicados.
Se propone **otra base**, `we_tech_checkout_test`. No usar `mdz3dstore_test` ni `we_tech_back_test`.
No tocar `backend_prod`, sus volúmenes, configuración, contenedores o puertos.
No conectar a `192.168.10.7` / `mdz3dstore` ni `192.168.10.191` / `we_tech_back`.

Se necesitan:

- Autorización posterior para crear una base/usuario exclusivos y escribir fixtures allí.
- Perfil privado de administrador **del MySQL de prueba**, aportado por DBA; no copiar credenciales productivas.
- UUID y hostname esperados de ese servidor, cotejados con el registro de creación/administrador.
  No aceptar automáticamente cualquier UUID devuelto por el servidor al que se logró conectar.
- Acceso Docker, espacio, imagen Node y acceso al registro de paquetes durante construcción.
  La ejecución final no necesita internet, WG, CA, tokens, Clerk, ERP NG ni Nave.
- Directorio de evidencia privado nuevo para cada ensayo. Los fixtures usan SKU y actores ficticios.

**Los pasos siguientes documentan el procedimiento reproducible usado por el operador.**
No repetirlos sin una nueva autorización de escritura y un directorio de ensayo nuevo.
Si falla un comando, detenerse: no continuar, no agregar `--force`, no cambiar guards para sortear el fallo.
El DDL MySQL no revierte con ROLLBACK: ante una ejecución parcial, inspeccionar antes de decidir limpieza.

## 1. Preparar artefacto de herramientas en Windows

Desde la raíz del repositorio, con dependencias locales ya instaladas. `build` sólo compila;
no iniciar `main.js`, Nest ni Docker Compose. La compilación debe incluir los archivos **locales**
de esta etapa y sus mapeadores, no sólo un archive del HEAD que aún no los contiene.

```powershell
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Compilacion fallida' }
if (!(Test-Path dist/src/erp/checkout-wg/checkout-wg-intento.service.js)) { throw 'Falta modulo compilado' }
$checkoutStage = Join-Path $PWD '.tmp/checkout-wg-artifact'
if (Test-Path $checkoutStage) { throw 'Usar un directorio de artefacto nuevo y revisado' }
New-Item -ItemType Directory -Path $checkoutStage | Out-Null
Copy-Item package.json,pnpm-lock.yaml -Destination $checkoutStage
Copy-Item dist -Destination $checkoutStage -Recurse
New-Item -ItemType Directory -Path "$checkoutStage/scripts/checkout-wg-prueba" -Force | Out-Null
Copy-Item scripts/checkout-wg-prueba/verify.cjs "$checkoutStage/scripts/checkout-wg-prueba/"
Copy-Item scripts/checkout-wg-prueba/Dockerfile "$checkoutStage/Dockerfile"
New-Item -ItemType Directory -Path "$checkoutStage/migrations" | Out-Null
Copy-Item migrations/20261212_create_checkout_wg_intento.sql "$checkoutStage/migrations/"
Push-Location $checkoutStage
tar -czf ../checkout-wg-alpine.tgz .
if ($LASTEXITCODE -ne 0) { Pop-Location; throw 'No se pudo empaquetar' }
Pop-Location
$checkoutArchive = Join-Path $PWD '.tmp/checkout-wg-alpine.tgz'
$checkoutHash = (Get-FileHash $checkoutArchive -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$checkoutArchive.sha256", "$checkoutHash  checkout-wg-alpine.tgz`n", [Text.Encoding]::ASCII)
tar -tzf $checkoutArchive
```

Revisar inventario: sólo package/lock, `dist`, ejecutor, Dockerfile y migración.
No incluir `.env`, perfiles MySQL, CA, token, node_modules de Windows, directorios privados o `.git`.
El `dist` completo contiene también código compilado no utilizado; el único entrypoint de esta imagen
es el verificador, que importa el servicio y mapeadores puros, **no AppModule/main**.
Este paquete es de herramientas, no un artefacto para publicar en `backend_prod`.
Transferir esos dos archivos al directorio privado `~/wetech-checkout-prueba/` de Alpine
mediante el mecanismo SSH autorizado; comparar el SHA256 también con el valor del equipo origen.

## 2. Inspección de sólo lectura en Alpine

Ejecutar y revisar **un comando a la vez**. No usar `docker inspect` sin formato (puede mostrar secretos).

```sh
umask 077
mkdir -p ~/wetech-checkout-prueba
cd ~/wetech-checkout-prueba
sha256sum -c checkout-wg-alpine.tgz.sha256
```

Esperado: `OK`, coincidente con el hash de origen. Después:

```sh
docker inspect --format '{{.Name}} hostname={{.Config.Hostname}} ports={{json .NetworkSettings.Ports}}' mysql_wetech_prueba
docker network inspect --format 'internal={{.Internal}} containers={{range .Containers}}{{.Name}} {{end}}' wetech_wg_test_net
```

Verificar que sea el contenedor de prueba, red interna `true`, sin MySQL publicado.
Si otro servicio comparte la red, registrarlo: una red interna reduce salidas externas pero no impide
acceso a otros miembros. El verificador sólo usa el hostname fijo de prueba y no tiene clientes HTTP.

Un DBA debe disponer dentro de ese contenedor de un perfil privado **temporal**
`/tmp/checkout-admin.cnf`, modo 0600, sin credenciales en argumentos/comandos compartidos.
No crear ese perfil desde `backend_prod`. No imprimirlo. Ejecutar por socket, no por una URL configurable:

```sh
docker exec mysql_wetech_prueba mysql --defaults-extra-file=/tmp/checkout-admin.cnf --protocol=SOCKET --host=localhost --socket=/var/run/mysqld/mysqld.sock --batch --skip-force --skip-reconnect --execute="SELECT @@server_uuid AS uuid, @@hostname AS hostname, VERSION() AS version, @@socket AS socket; SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='we_tech_checkout_test'; SELECT COUNT(*) AS cuenta_preexistente FROM mysql.user WHERE User='checkout_test';"
```

Esperado: versión `8.0.46`, UUID/hostname coincidentes con el registro independiente, base ausente y
`cuenta_preexistente=0`. Si el socket de la instalación difiere, usar el socket privado documentado por DBA;
no sustituir por un host remoto. No se listan usuarios, hashes de contraseñas ni datos de negocio.

## 3. Preparación autorizada de la base nueva

**Este paso sí escribe; ejecutarlo sólo cuando se autorice la preparación del ensayo.**
Una vez revisada la identidad, el DBA crea exclusivamente:

```sql
CREATE DATABASE we_tech_checkout_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Ejecutarlo por el mismo socket/perfil privado del paso anterior. No usar `IF NOT EXISTS`:
una base preexistente debe inspeccionarse, no asumirse vacía. Registrar UUID y hostname como valores
esperados (no secretos) en la sesión Alpine. Reemplazar los dos literales antes de ejecutar:

```sh
export CHECKOUT_EXPECTED_UUID='REEMPLAZAR-POR-UUID-APROBADO'
export CHECKOUT_EXPECTED_HOSTNAME='REEMPLAZAR-POR-HOSTNAME-APROBADO'
```

Validarlos antes de interpolar en SQL:

```sh
printf '%s\n' "$CHECKOUT_EXPECTED_UUID" | grep -Eq '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' || exit 1
printf '%s\n' "$CHECKOUT_EXPECTED_HOSTNAME" | grep -Eq '^[A-Za-z0-9._-]+$' || exit 1
test ! -e artifact || exit 1
mkdir artifact
tar -xzf checkout-wg-alpine.tgz -C artifact
```

Tras revisar la migración, ejecutar una sola vez en cliente batch sin force/reconnect:

```sh
docker exec -i mysql_wetech_prueba mysql --defaults-extra-file=/tmp/checkout-admin.cnf --protocol=SOCKET --host=localhost --socket=/var/run/mysqld/mysqld.sock --batch --skip-force --skip-reconnect --database=we_tech_checkout_test --init-command="SET @checkout_expected_uuid='$CHECKOUT_EXPECTED_UUID', @checkout_expected_hostname='$CHECKOUT_EXPECTED_HOSTNAME'" < artifact/migrations/20261212_create_checkout_wg_intento.sql
```

Esperado: guard `destino_checkout_test_verificado=1`, salida exitosa, una tabla creada.
Ante error, detenerse. **No ejecutar mediante SOURCE en sesión interactiva ni `--force`**:
la seguridad del guard depende de abortar el archivo en el primer error.
La migración rechaza nombre, UUID, hostname o versión incorrectos y cualquier tabla preexistente.
No ejecutar pruebas negativas apuntando a otro servidor real: usar sólo esquemas descartables autorizados.

Inspeccionar sin tocar datos:

```sh
docker exec mysql_wetech_prueba mysql --defaults-extra-file=/tmp/checkout-admin.cnf --protocol=SOCKET --host=localhost --socket=/var/run/mysqld/mysqld.sock --batch --skip-force --skip-reconnect --database=we_tech_checkout_test --execute="SHOW CREATE TABLE checkout_wg_intento; SHOW INDEX FROM checkout_wg_intento; SELECT COUNT(*) AS filas FROM checkout_wg_intento;"
```

Revisar PK, ambos UNIQUE, tres CHECK, DECIMAL(32,0), JSON, InnoDB y cero filas.

## 4. Cuenta de fixtures y configuración privada

No reutilizar el usuario SELECT del catálogo: esta prueba necesita INSERT/UPDATE **en su única tabla**.
El DBA prepara y ejecuta de forma privada (sin historial compartido) estas instrucciones;
la contraseña se genera y sustituye localmente, nunca se versiona ni se pasa por `-p...`:

```sql
CREATE USER 'checkout_test'@'%' IDENTIFIED BY '<SECRETO_NUEVO_SOLO_DE_ENSAYO>';
GRANT SELECT, INSERT, UPDATE ON we_tech_checkout_test.checkout_wg_intento TO 'checkout_test'@'%';
```

No conceder permisos globales, roles, DDL, DELETE ni GRANT OPTION. `%` sólo es aceptable mientras
MySQL permanezca sin puertos publicados, en la red interna autorizada. No copiar ese usuario a producción.
El verificador lee `SHOW GRANTS` sin imprimirlos y rechaza privilegios adicionales.
No se necesita `FLUSH PRIVILEGES` para CREATE USER/GRANT.

Crear por editor privado `~/wetech-checkout-prueba/checkout.json`, modo 0600, con **sólo**:

```json
{
  "user": "checkout_test",
  "password": "<SECRETO_NUEVO_SOLO_DE_ENSAYO>",
  "uuid": "<UUID_APROBADO>",
  "hostname": "<HOSTNAME_APROBADO>"
}
```

No imprimirlo. No acepta URL, puerto, base, variables adicionales ni opciones arbitrarias:
el destino de la herramienta está fijado a `mysql_wetech_prueba:3306/we_tech_checkout_test`.
La identidad y permisos se comprueban tras autenticar en ese MySQL y **antes de escribir fixtures**.
Son credenciales nuevas de ensayo; no se envían tokens WG ni credenciales NG.

## 5. Construir y ejecutar sólo el verificador

La construcción instala dependencias Linux con lockfile e ignora scripts de instalación.
No monta credenciales y no inicia el backend. Registrar el ID de imagen para repetir el ensayo;
el tag base Node puede variar entre construcciones.

```sh
docker build -t wetech-checkout-verifier:local artifact
docker image inspect --format '{{.Id}}' wetech-checkout-verifier:local
```

Preparar evidencia nueva (no se sobreescribe una ejecución anterior):

```sh
test ! -e evidence || exit 1
mkdir -m 700 evidence
chmod 600 checkout.json
```

Ejecutar, sin publicar puertos, sin privilegios, filesystem de imagen de sólo lectura y sin secretos WG:

```sh
docker run --rm --name wetech_checkout_verifier --network wetech_wg_test_net --user "$(id -u):$(id -g)" --read-only --cap-drop=ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,size=16m -e APP_ENV=test -e ERP_SOLO_LECTURA=true -e TIENDA_MANTENIMIENTO=true -e WG_API_ACTIVA=false -e WG_DESPACHO_ACTIVO=false -e WG_LECTURAS_ACTIVAS=false -v "$PWD/checkout.json:/run/secrets/checkout.json:ro" -v "$PWD/evidence:/evidence:rw" wetech-checkout-verifier:local exercise
```

Esperado: salida `OK exercise: ...`, exit code 0. Crea únicamente fixtures `test-...`.
No imprime cuerpos, claves de operación ni opciones de conexión. Cualquier `FALLO` exige detenerse;
por seguridad no vuelca la excepción del driver. Conservar evidencia y revisar privadamente, sin activar
logging SQL global ni compartir archivos de conexión. No limpiar/reintentar a ciegas.

La fase siguiente debe ejecutarse en **otro contenedor/proceso**, con los mismos argumentos,
cambiando únicamente `exercise` por `restart`:

```sh
docker run --rm --name wetech_checkout_verifier --network wetech_wg_test_net --user "$(id -u):$(id -g)" --read-only --cap-drop=ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,size=16m -e APP_ENV=test -e ERP_SOLO_LECTURA=true -e TIENDA_MANTENIMIENTO=true -e WG_API_ACTIVA=false -e WG_DESPACHO_ACTIVO=false -e WG_LECTURAS_ACTIVAS=false -v "$PWD/checkout.json:/run/secrets/checkout.json:ro" -v "$PWD/evidence:/evidence:rw" wetech-checkout-verifier:local restart
```

Esperado: `OK restart: ...`, exit code 0. Comprueba recuperación de incertidumbre sin volver a crear
la intención. Es una fase de uso único: su consulta reclama un token; no repetir esperando otra adquisición.
Guardar SHA256 de evidencia ficticia:

```sh
sha256sum evidence/checkout-restart.json > evidence/checkout-restart.sha256
```

No hay servicio que dejar corriendo: `--rm` elimina el verificador al terminar. Si queda bloqueado,
`docker stop wetech_checkout_verifier` detiene sólo esa herramienta. No detener/reiniciar MySQL ni backend_prod.
La cuenta, tabla y evidencia permanecen para revisión; limpieza/revocación por DBA mediante aprobación separada.
Eliminar el perfil administrador temporal mediante el procedimiento privado del DBA al terminar su uso.

## Matriz de pruebas y evidencia exigida

| Prueba real de persistencia       | Cobertura del ejecutor / criterio                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Identidad y permisos antes de DML | UUID/hostname/base/8.0.46, tabla única, permisos mínimos; fallo bloquea fixtures                     |
| Creación simultánea               | 10 llamadas, dos DataSources/pools independientes, un id y una fila                                  |
| UNIQUE y request inmutable        | Insert duplicado rechazado por motor; replay conserva precio; distinto medio → 409                   |
| Titularidad                       | Otro ámbito con id conocido → 404                                                                    |
| DECIMAL y JSON                    | Valor superior a 2^53 conserva centavos como string; cotización idéntica tras lectura                |
| Reserva exclusiva                 | Dos reclamos simultáneos, un ganador; no pago antes de confirmar                                     |
| Ambigüedad y generación           | 503 → incierta; nueva consulta; resultado del token viejo no pisa el actual                          |
| Puerta de pago                    | Fixture WG `reservado` vigente permite reclamo; pago simulado incierto persiste                      |
| Rollback InnoDB                   | UPDATE ficticio dentro de transacción abortada no deja error persistido                              |
| Reinicio de proceso               | Otro contenedor lee mismo id/externalId/cotización e incertidumbre; sólo consulta, no nueva creación |

**No confundir motor real con WG real:** los precios y respuestas de reserva/pago del ejecutor son ficticios.
No comprueba disponibilidad real, vencimiento real, importe fiscal ni idempotencia remota.

Antes de considerar la persistencia completamente validada, ampliar el ensayo en un MySQL
**descartable separado** (no reiniciar este MySQL compartido de prueba) para cubrir:

1. Guards negativos: nombre/UUID/hostname/versión incorrectos y tablas no vacías; verificar que no aparece DDL nuevo.
2. CHECK inválidos y nulabilidad; PK/externalId duplicados; límites DECIMAL, JSON malformado y rollback de creación completa.
3. Carreras entre expiración, confirmación y preparación de pago, tanto `online` como `transfer`; expiry guiada
   por reloj DB; lease agotado tras crash; no renovación por replay. No cambiar el reloj del servidor compartido.
4. Deadlocks/lock timeout reales, agotamiento de los tres reintentos locales y pérdida de conexión alrededor de COMMIT;
   recuperar consultando la misma clave, nunca suponiendo que una excepción implica rollback remoto.
5. Caída de proceso antes/después de persistir reclamo y respuesta, respuesta tardía y PREPARADO tras vencer reserva.
   No repetir ALTA ni intención de pago al recuperar. Pruebas de matar conexiones requieren permisos DBA
   adicionales sólo en ese motor descartable; no ampliar los del verificador normal.

Las reglas anteriores tienen cobertura con mocks en `checkout-wg.spec.ts`, pero **los fallos del driver,
aislamiento y recuperación del motor aún requieren evidencia nativa**. Este ejecutor es una primera
prueba integrada, no cubre por sí solo toda esa matriz ni las 43 integraciones existentes omitidas.
No asignar el estado “aprobado” a las filas pendientes sin registrar su ejecución.

## Aprobación

Registrar fecha, operador, UUID/hostname (sin secretos), versión exacta, SHA del artefacto, ID de imagen,
estructura revisada, salidas resumidas, exit codes y hashes de evidencia. Aprobación parcial si sólo
se ejecuta el smoke: declarar los casos restantes pendientes. Aprobación de persistencia requiere además
la matriz ampliada, sin pérdida de precisión, filas duplicadas, sobrescritura por tokens viejos o bypass de reserva.
Esto **no autoriza** activar WG, integrar reservas/pagos, publicar rutas ni desplegar el backend.
