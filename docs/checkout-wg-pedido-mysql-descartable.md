# Ensayo MySQL del pedido WG local — preparación, sin ejecución

## Decisión y límites

**Usar un servidor descartable NUEVO.** No reutilizar ni modificar
`mysql_wg_v5_descartable`, `mysql_wetech_prueba`, sus redes/volúmenes ni evidencias.
No se hizo ninguna conexión a Alpine/MySQL/WG/Nave durante esta preparación.

Motivos comprobados por archivos locales:

1. `scripts/v5-financiero-mysql/prepare.cjs` crea 64 pedidos WG con total legado.
   La migración nueva exige `NOT EXISTS pedido WHERE erp_camino='WG'`: rechazaría
   ese estado. No se comprobó nuevamente la base remota ni se presupone su estado.
2. Modificar las tablas del entorno V5 cambiaría la identidad de esquema aprobada
   y contaminaría la investigación de permisos/deadlocks. No borrar sus fixtures.
3. El bootstrap antiguo usa la entidad actual de intento antes de que exista
   pedido_id. No reejecutarlo con fuentes nuevas sobre el entorno viejo. El nuevo
   preparador inserta el centinela V4 por SQL con columnas previas a la migración.

Se puede reutilizar **la imagen inmutable** del ejecutor Node, si se verifica ID,
versión y dependencias; nunca sus contenedores, datos o perfiles de acceso.

## Alcance SQL y compatibilidad

La migración `20261218_checkout_wg_pedido_local.sql` no fue modificada ni ejecutada.
Contiene cinco sentencias de guard y dos ALTER:

| Tabla | Cambio |
|---|---|
| pedido | total conserva INT firmado pero admite NULL; agrega total_wg_centavos DECIMAL(32,0) nullable y CHECK de representación por camino. |
| checkout_wg_intento | Agrega pedido_id INT nullable, UNIQUE y FK hacia pedido.id con RESTRICT. |
| checkout_wg_pago | Sin cambios por esta migración. |
| erp_outbox | Sin cambios por esta migración. |

Para NG: total no nulo y centavos WG nulos. Para WG: total legado nulo y centavos
WG no nulos/positivos. No se actualizan valores NG. ALTER puede reconstruir tabla,
tomar metadata locks y producir commit implícito: no es una migración online
certificada ni se puede envolver en un rollback transaccional.

Dependencias reales: MySQL 8.0.46, esquema `we_tech_checkout_test`, pedido InnoDB con
PK id INT firmado y total INT firmado NOT NULL/sin default; V4 instalado sin
pedido_id; ausencia de pedidos WG. No depende de tabla financiera ni de outbox
para ejecutarse, pero este ensayo instala ambas para verificar coexistencia.

Orden del montaje NUEVO:

1. V4 `20261212_create_checkout_wg_intento.sql` sobre base vacía.
2. Pedido ficticio desde las columnas de la entidad actual, sin relaciones ajenas.
3. `20261207_create_erp_outbox.sql` y `20261209_outbox_revision_pagos.sql`.
4. Centinelas ficticios NG/V4/outbox; **sin pedidos WG**.
5. `20261216_checkout_wg_pago.sql` y centinela V5 con FK a esos registros.
6. Capturar hashes; ejecutar la migración de pedido local; comparar.

V5 referencia pedido.id e intento.id, que no cambian; la FK nueva no forma un ciclo.
La inspección indica compatibilidad con V5 ya instalado, pendiente de motor real.
El orden inverso también satisface sus guards por inspección, pero NO está probado
ni incluido en el ejecutor. No se invoca ni modifica el servicio financiero.

La tabla pedido del ensayo reproduce columnas TypeORM, no es un dump ni acredita
compatibilidad con índices/triggers ajenos que puedan existir en un despliegue.

## Recursos propuestos, todavía no autorizados

| Recurso | Nombre nuevo |
|---|---|
| Host operador | wetech en Alpine 192.168.10.100 |
| Directorio | /home/wetech/wetech-wg-pedido-prueba |
| Contenedor | mysql_wg_pedido_descartable |
| Hostname MySQL | wg-pedido-test |
| Red bridge internal | wetech_wg_pedido_test_net |
| Volumen | wetech_wg_pedido_test_data |
| Base | we_tech_checkout_test, dentro del servidor nuevo |
| Usuarios nuevos | pedido_test@%, pedido_assert@%, solo red aislada |
| Puertos | Ninguno publicado |

MySQL debe usar InnoDB, modo estricto, foreign_key_checks activo,
innodb_flush_log_at_trx_commit=1. No desactivar CHECK/FK. El ejecutor necesita
Node 22.24.0, mysql2, TypeORM y dependencias del lockfile; no arranca Nest.

## Artefacto local congelado

Archivo: `.tmp/wg-pedido-9921f8f2-feb6-4a0e-8620-a15bef3bfa6f.tgz`.

SHA-256: `21ddffe1cdf45643ec40ab91ab2787ed578d42b1fb88367c72109211336ef0cb`.

SHA-256 INPUTS.sha256: `b54d892f30f37876a97018052f37eb0d395dbb888c08abb9cb95d7941a4f0ce5`.

329 archivos: compilado, SQL, ejecutores, metadata y manifest. SOURCE.json conserva
HEAD y hashes de las fuentes locales, incluidos cambios sin commit. No incluye
.env, perfiles, certificados, credenciales, dumps ni node_modules. No es un
artefacto de despliegue. Un nuevo empaquetado cambia hashes y requiere revisión.

Generación local reproducible, sin conexión (ya realizada para este paquete):

```powershell
node scripts/wg-pedido-mysql/pack.cjs
```

Se compila en .tmp y se construyen metadatos en memoria, sin DataSource.initialize.
No se repitieron las 422 pruebas ni las fases C/C.1 financieras.

## Puntos de autorización

**A:** aprobar únicamente nombres nuevos, creación Docker, credenciales ficticias
y lectura de identidad. Si un nombre está ocupado: detenerse, no reutilizarlo.
Registrar container ID, network ID, identidad del volumen (nombre/CreatedAt/driver),
MySQL image ID, Node image ID, hostname, UUID, versión y hash del paquete.

**B:** después de A, autorizar expresamente esos IDs/UUID y hash para bootstrap,
los SQL de dependencias enumerados, migración nueva, centinelas ficticios y CREATE
USER/GRANT limitados. No autoriza pruebas concurrentes ni DML de ejercicio.

**C:** después de B satisfactorio, autorizar únicamente pruebas del pedido local:
fixtures nuevos, dos pools/12 llamadas, violaciones de constraints en rollback,
fallos inyectados antes/después de commit y recreación del pool cliente. No incluye
SIGKILL, reinicio de MySQL, pagos, proveedores ni la fase C financiera.

Los valores de WG_PEDIDO_AUTORIZACION son seguros de operación, no sustituyen
estas aprobaciones. No hay ninguna fase autorizada para ejecutarse ahora.

## Comandos futuros — NO ejecutar hasta la autorización correspondiente

### A. Comprobación de nombres y preparación de recursos

Ejecutar cada bloque por separado, revisando resultado. No hacer pull ni construir
imágenes sin aprobar previamente su procedencia. La imagen Node citada es la del
ensayo anterior; verificar que realmente contiene dependencias en /work/node_modules.

```sh
set -eu
docker info >/dev/null
for n in mysql_wg_pedido_descartable; do
  if docker container inspect "$n" >/dev/null 2>&1; then echo 'CONFLICTO contenedor'; exit 1; fi
done
if docker network inspect wetech_wg_pedido_test_net >/dev/null 2>&1; then echo 'CONFLICTO red'; exit 1; fi
if docker volume inspect wetech_wg_pedido_test_data >/dev/null 2>&1; then echo 'CONFLICTO volumen'; exit 1; fi
WG_PEDIDO_NODE_IMAGE='sha256:f7f0a3a2f851d26560bd381e810e12f099a5c20ff480d021b82a7bfe8cbc748f'
docker image inspect "$WG_PEDIDO_NODE_IMAGE" --format '{{.Id}}'
docker image inspect mysql:8.0.46 --format '{{.Id}}'
```

Guardar/aprobar el ID de MySQL mostrado. Si falta una imagen o falla Docker,
detenerse. Solo después de A, crear directorios NUEVOS y copiar desde Windows el
paquete y su .sha256 al directorio raíz propuesto, sin copiar secretos existentes.

```sh
umask 077
test ! -e /home/wetech/wetech-wg-pedido-prueba
mkdir -m 700 /home/wetech/wetech-wg-pedido-prueba
cd /home/wetech/wetech-wg-pedido-prueba
mkdir -m 700 private evidence artifact
# DETENERSE: copiar aqui el paquete y su .sha256; comprobar hash antes de extraer.
```

```sh
cd /home/wetech/wetech-wg-pedido-prueba
sha256sum -c wg-pedido-9921f8f2-feb6-4a0e-8620-a15bef3bfa6f.tgz.sha256
tar -xzf wg-pedido-9921f8f2-feb6-4a0e-8620-a15bef3bfa6f.tgz -C artifact
(cd artifact && sha256sum -c INPUTS.sha256 >/dev/null)
docker run --rm --pull=never --network=none --read-only --entrypoint node \
  "$WG_PEDIDO_NODE_IMAGE" -e 'const a=require("node:assert/strict");a.equal(process.version,"v22.24.0");require.resolve("mysql2/promise");require.resolve("typeorm");console.log("Ejecutor disponible")'
```

Generar una contraseña NUEVA dentro de private sin imprimirla:

```sh
docker run --rm --pull=never --network=none --read-only --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$PWD/private,dst=/private" --entrypoint node "$WG_PEDIDO_NODE_IMAGE" \
  -e 'require("node:fs").writeFileSync("/private/root-password",require("node:crypto").randomBytes(32).toString("hex"),{mode:0o600,flag:"wx"})'
```

El siguiente comando requiere `WG_PEDIDO_MYSQL_IMAGE` con el ID aprobado, no tag:

```sh
: "${WG_PEDIDO_MYSQL_IMAGE:?Falta ID MySQL aprobado}"
docker network create --internal --label wetech.ensayo=pedido-local-20261218 wetech_wg_pedido_test_net
docker volume create --label wetech.ensayo=pedido-local-20261218 wetech_wg_pedido_test_data
docker run -d --pull=never --name mysql_wg_pedido_descartable --hostname wg-pedido-test \
  --network wetech_wg_pedido_test_net --label wetech.ensayo=pedido-local-20261218 \
  --mount type=volume,src=wetech_wg_pedido_test_data,dst=/var/lib/mysql \
  --mount "type=bind,src=$PWD/private/root-password,dst=/run/secrets/root-password,readonly" \
  -e MYSQL_ROOT_PASSWORD_FILE=/run/secrets/root-password -e MYSQL_ROOT_HOST=% \
  "$WG_PEDIDO_MYSQL_IMAGE" --innodb-flush-log-at-trx-commit=1 --default-time-zone=+00:00
```

No -p, puertos publicados ni mounts adicionales. MYSQL_ROOT_HOST=% es solo para
el servidor nuevo aislado. No reutilizar contraseña/cuenta de ningún otro MySQL.
Esperar arranque sin reiniciar otros servicios. Consulta de identidad por socket:

```sh
docker exec mysql_wg_pedido_descartable sh -c \
  'MYSQL_PWD="$(cat /run/secrets/root-password)" mysql --protocol=socket -uroot --batch --skip-column-names --execute="SELECT @@server_uuid,@@hostname,VERSION(),@@innodb_flush_log_at_trx_commit"'
```

### Preflight obligatorio antes de inspect, B y C

Registrar/aprobar estos resultados sanitizados; repetir y comparar, no aceptar
automáticamente IDs nuevos. Docker inspect se limita a campos sin contraseñas.

```sh
docker container inspect mysql_wg_pedido_descartable --format \
  'id={{.Id}} image={{.Image}} estado={{.State.Status}} red={{.HostConfig.NetworkMode}} redes={{len .NetworkSettings.Networks}} bindings={{len .HostConfig.PortBindings}} publishAll={{.HostConfig.PublishAllPorts}} privileged={{.HostConfig.Privileged}} mounts={{json .Mounts}}'
docker network inspect wetech_wg_pedido_test_net --format \
  'id={{.Id}} internal={{.Internal}} miembros={{json .Containers}}'
docker volume inspect wetech_wg_pedido_test_data --format \
  'nombre={{.Name}} created={{.CreatedAt}} driver={{.Driver}} labels={{json .Labels}}'
sha256sum wg-pedido-9921f8f2-feb6-4a0e-8620-a15bef3bfa6f.tgz
(cd artifact && sha256sum -c INPUTS.sha256 >/dev/null)
```

Exigir running, una red con nombre/ID aprobados, internal=true, sin bindings ni
publishAll/privileged; únicamente MySQL como miembro antes del runner; volumen
aprobado y único bind root-password. Sin host network, Docker socket ni servicios
ajenos. UUID/hostname/versión deben seguir iguales. Si difiere algo: detenerse.

Con el UUID recién verificado en `WG_PEDIDO_UUID`, crear root.json por Node sin
mostrar contraseña; no reutilizar root.json V5. El perfil fija el manifest aprobado:

```sh
: "${WG_PEDIDO_UUID:?Falta UUID aprobado}"
docker run --rm --pull=never --network=none --read-only --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$PWD/private,dst=/private" --env WG_PEDIDO_UUID \
  --entrypoint node "$WG_PEDIDO_NODE_IMAGE" -e 'const f=require("node:fs");f.writeFileSync("/private/root.json",JSON.stringify({user:"root",password:f.readFileSync("/private/root-password","utf8"),uuid:process.env.WG_PEDIDO_UUID,hostname:"wg-pedido-test",manifestSha256:"b54d892f30f37876a97018052f37eb0d395dbb888c08abb9cb95d7941a4f0ce5"}),{mode:0o600,flag:"wx"})'
```

### Ejecutor común y fases con detención

Definir esta función no ejecuta SQL. B monta private escribible para generar
app.json/assert.json, modo 0600. C recibe solo esos dos archivos readonly, sin root.

```sh
wg_pedido_run() {
  local fase="$1" script="$2" argumento="${3:-}"
  case "$fase" in
    INSPECCIONAR_WG_PEDIDO)
      set -- --mount "type=bind,src=$PWD/private,dst=/run/private,readonly" ;;
    PREPARAR_WG_PEDIDO)
      set -- --mount "type=bind,src=$PWD/private,dst=/run/private" ;;
    PROBAR_WG_PEDIDO)
      set -- --mount "type=bind,src=$PWD/private/app.json,dst=/run/private/app.json,readonly" \
             --mount "type=bind,src=$PWD/private/assert.json,dst=/run/private/assert.json,readonly" ;;
    *) echo 'Fase no permitida'; return 1 ;;
  esac
  docker run --rm --pull=never --read-only --user "$(id -u):$(id -g)" \
    --network wetech_wg_pedido_test_net --cap-drop=ALL --security-opt=no-new-privileges \
    --cpus=1 --memory=512m --tmpfs /tmp:rw,noexec,nosuid,size=32m \
    --mount "type=bind,src=$PWD/artifact,dst=/artifact,readonly" \
    "$@" \
    --mount "type=bind,src=$PWD/evidence,dst=/evidence" \
    -e NODE_PATH=/work/node_modules -e APP_ENV=test -e ERP_SOLO_LECTURA=true \
    -e TIENDA_MANTENIMIENTO=true -e WG_API_ACTIVA=false -e WG_DESPACHO_ACTIVO=false \
    -e WG_LECTURAS_ACTIVAS=false -e CHECKOUT_WG_HTTP_ACTIVO=false \
    -e CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=false -e "WG_PEDIDO_AUTORIZACION=$fase" \
    --entrypoint node "$WG_PEDIDO_NODE_IMAGE" "/artifact/scripts/wg-pedido-mysql/$script.cjs" "$argumento"
}
```

Después de A y preflight autorizado, inspección SQL de solo lectura:

```sh
wg_pedido_run INSPECCIONAR_WG_PEDIDO prepare inspect
(cd evidence && sha256sum -c inspeccion.json.sha256)
```

Comprobar hashes desde evidence: los archivos .sha256 contienen el basename.

**DETENERSE para B**, aprobando IDs/UUID/hash e inspeccion.json. Entonces:

```sh
# Repetir preflight. La funcion monta private escribible solo en B.
wg_pedido_run PREPARAR_WG_PEDIDO prepare prepare
(cd evidence && sha256sum -c antes-migracion.json.sha256 && sha256sum -c preparacion.json.sha256)
```

No relajar identidad ni permisos del filesystem; conservar los perfiles privados.

**DETENERSE para C**, revisando constraints, centinelas y alcance de DML. Entonces:

```sh
# Repetir preflight. No usar root.json para las conexiones de ejercicio.
wg_pedido_run PROBAR_WG_PEDIDO exercise
(cd evidence && sha256sum -c concurrencia.json.sha256 && sha256sum -c resultados.json.sha256)
```

Un fallo detiene el ensayo; conservar recursos/evidencias, no limpiar/recrear ni
volver a ejecutar fases sobre resultados parciales. No hay comando automático de
rollback DDL ni de eliminación de contenedores/volúmenes.

## Casos preparados y criterios

| Grupo | Motor real que debe probarse tras autorización |
|---|---|
| Guards | UUID incorrecto rechaza antes de ALTER, snapshot sin cambios; identidad correcta permite migrar. Otros guards revisados estáticamente, no se simula otra versión real. |
| Estructura | UNIQUE/FK/CHECK nuevos; V5 conserva 3 UNIQUE, 4 FK y 3 CHECK; total nullable y centavos DECIMAL(32,0). |
| Concurrencia | Dos pools, 12 llamadas a materializarPedido, un pedido y un vínculo, 11 reenvíos; mismo externalId. Se conservan todos los resultados con allSettled. |
| Integridad | UNIQUE de vínculo, clave y externalId del intento; FK inexistente y DELETE RESTRICT; son transacciones revertidas. |
| NG/WG | WG admite legado NULL y centavos positivos; rechaza cero, negativos, NULL o total legado no NULL; NG rechaza legado NULL o centavos WG. |
| Precisión | 1 y 10001 centavos; sondas SQL de 16/32 dígitos, overflow de 33. Driver devuelve cadenas. Sondas fuera del límite comercial no son presupuestos V3 válidos. |
| Rollback | INSERT real seguido de fallo inyectado al guardar enlace: ambos se revierten; replay recupera. |
| ACK | COMMIT real seguido de excepción cliente inyectada; nuevo pool recupera el mismo pedido. No se presenta como pérdida de red ni caída de MySQL real. |
| V5 | INSERT financiero ficticio solo en rollback comprueba FK hacia intento/pedido nuevos; no llama al servicio financiero ni registra un pago real. |
| Centinelas | Hash de valores anteriores NG/V4/V5/outbox igual antes/después; solo dos DDL cambian. AUTO_INCREMENT se normaliza al hashear DDL porque las sondas consumen IDs. |

DECIMAL(32,0) preserva **enteros** exactos; MySQL puede redondear una entrada con
fracción. Se registra CAST('100.5' AS DECIMAL(32,0)) como límite del motor, no se
declara que CHECK valide la sintaxis original. El servicio recibe centavos enteros
del snapshot V3 validado; mantener esa barrera. No convertir importes a Number.

Los hashes de datos comparan columnas originales; las columnas nuevas deben ser
NULL en los centinelas. La preparación comprueba filas completas equivalentes
salvo esas columnas y la ejecución compara solamente los cuatro centinelas fijos.
Financiero/outbox no deben ganar filas comprometidas durante este ensayo.

pedido_test: SELECT/INSERT pedido; SELECT/INSERT/UPDATE intento; SELECT financiero
y outbox. No UPDATE pedido: este servicio solo lo inserta/consulta. pedido_assert
es una cuenta separada de verificación con SELECT/INSERT/UPDATE/DELETE solo en las
cuatro tablas descartables; no DDL, GRANT ni privilegios globales. Nunca reutilizar
estos grants como receta del usuario financiero V5 ni de producción.

## Resultado real de esta preparación

9 verificaciones nuevas offline aprobadas; cinco ejecutores con sintaxis válida;
paquete compilado y metadata construida sin conexión. **Ensayo MySQL pendiente**:
no se ejecutaron Docker remoto, DDL, fixtures, grants, concurrencia ni COMMIT real.
Las herramientas son propuestas revisables, no ejecutores certificados por MySQL.
