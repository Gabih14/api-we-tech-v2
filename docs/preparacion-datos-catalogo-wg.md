# Catálogo WG: propuesta de estructura y datos mínimos

> Decisión vigente 12/12/2026: **no ejecutar extracciones NG como prerrequisito**.
> Primero consultar el catálogo MINORISTA WG autorizado y comprobar si ofrece los metadatos requeridos.
> Cualquier extracción adicional de NG necesita aprobación escrita de Federico con tablas y finalidad.
> Los resultados con fixtures siguientes siguen siendo válidos para las herramientas; no autorizan
> exportaciones reales. Ver [plan actualizado](plan-migracion-wg-20261212.md#5-qué-necesita-react-y-qué-ofrece-wg).

**Revisión vigente contra el dump real NG 5.5.62:** ver
[correcciones y revalidación](revalidacion-unique-catalogo-wg.md) y
[comparación de todas las columnas](comparacion-columnas-ng-catalogo-wg.md).
UNIQUE multihex, tipo de lote_existencia y defaults corregidos; 97 pruebas aprobadas.

Actualizado el 11/12/2026. **VALIDADO CON DATOS FICTICIOS EN MYSQL DESCARTABLE.**
Se ejecutaron 97 pruebas aprobadas sobre herramientas offline y motores locales
8.0.46/8.0.43 independientes. Ver [resultados, alcance y reproducción](validacion-scripts-datos-catalogo-wg.md).
No hubo consultas productivas, acceso al MySQL preparado de Alpine ni llamadas WG.
Los comandos operativos de este documento son para una ejecución futura expresamente
autorizada, en el orden indicado. No se autoriza ninguna exportación real por estos resultados.

Primer paso operativo: [inspección manual de compatibilidad del origen NG](compatibilidad-origen-ng-catalogo-wg.md),
limitada a metadatos; no exporta filas ni escribe en las bases test.
Para elegir IDs antes de una exportación, usar el [procedimiento GET de candidatos WG](seleccion-cohorte-wg-prueba.md)
y su [plantilla de aprobación](cohorte-wg-aprobacion.example.md), sin arrancar el backend.

Destino informado por Gabriel: Alpine `192.168.10.100`, contenedor
`mysql_wetech_prueba`, MySQL 8.0.46, volumen `wetech_mysql_prueba_data`, red interna
`wetech_wg_test_net`, sin puertos publicados. Bases vacías existentes:
`mdz3dstore_test` y `we_tech_back_test`. No se verificó remotamente esa información.
`backend_prod` queda fuera del procedimiento.

## 1. Evidencia del código e inventario

- [Controlador](../src/stk-item/stk-item.controller.ts): GET catálogo (líneas 59–80)
  y mayorista (83–116), este último con ClerkAuthGuard y MayoristaGuard.
- [WgCatalogoService](../src/erp/wg/wg-catalogo.service.ts), línea 59: obtiene
  metadatos con `ng.leerCatalogo(filtros, false)` y luego proyecta precios, moneda
  y disponibilidad WG. La base de metadatos no es la base utilizada por la API WG.
- [StkItemService](../src/stk-item/stk-item.service.ts), línea 515: getCatalogo;
  532–535: relaciones `stkPrecios.moneda`, `stkExistencias`, `familia2`;
  566 en adelante: atributos propios y del padre inmediato; 931: extrae URL de foto.
- [ColorsService](../src/colors/colors.service.ts), línea 138: diccionario ERP,
  puente back con grupo y tabla ERP multihex. Una fila ausente en el puente no
  equivale a `active=false`; omitirlo puede cambiar agrupación/visibilidad de colores.
- Las columnas de `10_schema.sql` se derivan de las entidades TypeORM de
  `stk-item/entities`, `stk-precio/entities`, `stk-existencia/entities`,
  `stk-deposito/entities`, `bas-moneda/entities`, `colors/entities` y de la entidad
  StkFamilia. Esto no certifica que el esquema productivo coincida con el ORM.

Inventario del perfil propuesto: **10 tablas ERP y 2 back**. Siete tablas ERP
intervienen directamente en la consulta minorista; otras tres cubren las relaciones
de las entidades y las lecturas auxiliares de colores. No se replican todas las
entidades de AppModule: `synchronize:false` no crea sus tablas al arrancar.

| Base destino | Tabla | Filas propuestas | Dependencia / motivo |
|---|---|---|---|
| mdz3dstore_test | stk_item | Sí: 1–50 SKU aprobados y sus padres inmediatos | Identidad, descripción, grupo, subgrupo, familia, visible, is_padre, id_padre |
| mdz3dstore_test | stk_familia | Sólo familias referidas | stk_item.familia → id |
| mdz3dstore_test | stk_atributo | Sólo valores utilizados de clases aprobadas | Diccionario: marcas, material, línea, origen, peso, colores y facetas |
| mdz3dstore_test | stk_atributo_nodo | Sólo árboles de los SKU/padres y clases aprobadas | arbol → item.id; atributo/atributo_padre → diccionario; relaciones lógicas, sin FK ORM |
| mdz3dstore_test | stk_precio | Vacía; estructura necesaria para JOIN | item → stk_item; moneda → bas_moneda; precio final proviene de WG |
| mdz3dstore_test | bas_moneda | Vacía | Estructura del JOIN de precios; moneda comercial proviene de WG |
| mdz3dstore_test | stk_existencia | Vacía; estructura necesaria para JOIN | item → stk_item; deposito → stk_deposito; disponible final proviene de WG |
| mdz3dstore_test | stk_deposito | Vacía | Relación declarada por entidad de existencias |
| mdz3dstore_test | stk_atributo_arbol | Vacía | Entidad de árboles; el catálogo consulta nodo.arbol por ID del item, sin JOIN a esta tabla |
| mdz3dstore_test | stk_atributo_color_hex | Vacía por defecto; filas de colores usados si se aprueba | atributo_id → stk_atributo; necesaria para lectura auxiliar /colors |
| we_tech_back_test | colors | Vacía por defecto; opcional sólo puentes aprobados | stk_atributo_id → ERP lógico, color_group_id → color_groups |
| we_tech_back_test | color_groups | Vacía por defecto; opcional grupos referidos | Agrupación visual de colores |

Orden de carga: familias → items → atributos → nodos → multihex → grupos → puentes.
No hay FK entre bases. `id_padre` y nodos se validan explícitamente; no se inventan
restricciones que el ORM no declara. Se rechaza una jerarquía de más de un padre:
revisar el caso antes de ampliar la política, sin copiar árboles recursivos a ciegas.

**Fuera del paquete:** clientes, ecommerce_usuario, pedidos, cobros, transferencias,
comprobantes, usuarios de aplicación, claves, sesiones, archivos adjuntos,
outbox y logs. No se lee `sys_image`: aquí la foto sale de stk_item.foto.
No se exportan notas, presentación, el BLOB foto original, precios ni stock NG.

Mayorista usa los mismos metadatos, pero además exige una sesión Clerk real y una
identidad aprobada en `ecommerce_usuario`. Esa tabla y sus filas **no están incluidas**.
Requiere preparar por separado una identidad sintética autorizada, sin copiar clientes.
`GET /auth/me` hace INSERT IGNORE y debe continuar bloqueado con cuentas SELECT.
Este paquete no permite declarar aprobada la prueba mayorista.

## 2. Política de selección y revisión humana

Archivos en [scripts/wg-catalogo-datos](../scripts/wg-catalogo-datos):

- `policy.example.json`: bloqueado por defecto. Copiar fuera de Git, seleccionar
  SKU reales de WG, clases exactas de atributos y registrar hostname/server_id/versión
  de cada origen. No contiene credenciales. Se requieren las dos aprobaciones
  explícitas de exportación y revisión comercial sin datos personales.
- `pack.cjs`: herramienta offline; no abre sockets ni ejecuta mysql ni procesos.
  Genera SELECT de columnas permitidas y compila una carga después de revisar hashes.
  Exige conteos para cada tabla y marca final; rechaza TSV anteriores sin estas marcas.
- `approval.example.json`: bloqueado; aprobación independiente de política y TSV.
- `10_schema.sql`: DDL nuevo para MySQL 8, sin copiar DDL de producción.
- `00_guard.sql`: comprobaciones incorporadas en el SQL de datos generado.
- `30_validate.sql`: controles posteriores de sólo lectura.
- `40_select_grants.sql`: propuesta posterior para dos cuentas nuevas sin privilegios.

Seleccionar una cohorte comercial representativa: variantes con padre y sin padre,
familias distintas, materiales, colores simples/múltiples, distintos pesos y SKU
visibles/no disponibles. Deben pertenecer a WG PRUEBA. Registrar qué caso cubre cada
SKU. No hace falta consultar WG desde estos scripts para preparar la política.

Las clases permitidas deben incluir todas las que forman la identidad de los SKU
seleccionados: Marca, Material, Línea y Origen; además Peso Neto, Colores y las
facetas utilizadas. Revisar nombres exactos contra metadatos autorizados. Omitir una
clase puede agrupar variantes incorrectamente; el ensayo no debe ocultarlo.

`includeColorExtras=true` requiere confirmar previamente que la tabla multihex existe
en el ERP origen. `colorAttributeIds` habilita una exportación back separada sólo
de esos puentes y sus grupos. Con lista vacía, NO se necesita consultar al servidor
back de producción: se crean sus dos estructuras localmente y quedan vacías.
La fidelidad visual de colores requiere aprobar esos extras o registrar la limitación.

Las imágenes se incorporan mediante `images: {"SKU": "https://host/ruta-publica"}`
y `imageHosts` aprobados. No se consulta el BLOB original: no se pueden extraer
accidentalmente binarios, adjuntos o URLs firmadas desde ese campo. Se rechazan URL
con usuario, contraseña, query o fragmento. Revisar también la ruta y el dominio:
la validación sintáctica no demuestra que una URL sea pública o esté libre de datos
personales. Sin URL aprobada, foto queda NULL y la prueba de imagen queda pendiente.

La clasificación comercial necesita revisión del propietario: una descripción o un
nombre de atributo también podría contener información personal. La lista de columnas
reduce exposición, pero no sustituye esa revisión. Primero aprobar el subconjunto
comercial; luego revisar el TSV decodificado en un directorio privado antes de importar.

## 3. Compatibilidad 5.5 → 8.0.46

- No usar mysqldump ni trasladar CREATE TABLE, DEFINER, triggers, eventos, vistas,
  rutinas, usuarios ni tablas de sistema del origen. Las consultas fuente sólo
  admiten tablas base, no vistas con permisos/funciones inesperados.
- SELECT usa funciones disponibles en 5.5, sin JSON, CTE, columnas generadas ni
  sintaxis moderna. Exporta texto convertido a utf8mb4 y codificado HEX; `~` distingue
  NULL de cadena vacía. SHOW WARNINGS obliga a revisar errores de conversión: cualquier
  salida inesperada bloquea el compilador. Confirmar los charset reales del origen;
  texto ya mal codificado no se arregla automáticamente.
- Destino InnoDB, utf8mb4_unicode_ci. Puede diferir del charset/collation del ERP:
  comprobar acentos, ñ, mayúsculas, espacios finales y colisiones de ID/índices UNIQUE.
  Un duplicado debe abortar: no se usa IGNORE, REPLACE ni normalización de SKU.
- `visible` conserva BIT(1), compatible con el transformador Buffer del ORM;
  `is_padre` conserva TINYINT. En la exportación se convierten flags a texto 0/1
  explícitamente; no se confunde el byte binario BIT con la cadena de número.
- DECIMAL permanece DECIMAL en las estructuras; no se exportan importes NG ni se
  convierten importes WG. El formato React sin centavos sigue siendo una decisión
  funcional vigente; este procedimiento no lo modifica.
- No se importan fechas cero heredadas ni timestamps de producción. Back genera
  timestamps nuevos para estos metadatos. El SQL de destino exige modo estricto.
- Se mantienen FK activas; no se usa FOREIGN_KEY_CHECKS=0. Carga de datos en una
  transacción InnoDB entre ambas bases; DDL y GRANT tienen commits implícitos y no
  son transaccionales. Preparar el destino con exclusividad, sin backend concurrente.
- Revisar versiones de cliente, TLS y plugin de autenticación. Un cliente moderno
  puede rechazar TLS/cifrados del servidor 5.5. No desactivar TLS ni cambiar producción
  para que pase: acordar con DBA un cliente/canal compatible autorizado.

## 4. Pasos futuros: preparación offline y exportación autorizada

**No ejecutar ahora.** Ejemplos para shell POSIX en una máquina de preparación con
Node 20+ y cliente mysql compatible instalados; los pasos Docker de destino se hacen
en Alpine. Mantener código y datos en directorios distintos, fuera de Git y del
contexto de build. Sustituir rutas de ejemplo por rutas absolutas revisadas.

Crear previamente `/srv/private/wg-catalogo` con acceso sólo del operador. Copiar
las plantillas a ese directorio y editar allí; no guardar selecciones/exportaciones
reales en el repo. La política de ejemplo no permite generar SQL sin aprobación.

```sh
# Sólo después de aprobar selección e identidades de origen.
node /ruta/api-we-tech-v2/scripts/wg-catalogo-datos/pack.cjs prepare \
  /srv/private/wg-catalogo/policy.json /srv/private/wg-catalogo/sql
```

DBA debe suministrar perfiles mysql privados `[client]` de cuentas auditoras
SELECT-only nuevas/aprobadas; no copiarlas del .env ni del contenedor backend_prod.
No incluir passwords en comandos, scripts, variables de shell, Git ni ejemplos.
Cada perfil debe tener permisos 0600 y configuración TLS de identidad acordada;
no activar logs de consultas/respuestas con secretos. No mostrar su contenido.
Permisos mínimos de lectura del origen: SELECT sobre `stk_item`, `stk_familia`,
`stk_atributo` y `stk_atributo_nodo`; agregar `stk_atributo_color_hex` sólo si fue
aprobado. Para la variante opcional back: SELECT sobre `colors` y `color_groups`.
No se necesita FILE, LOCK TABLES, RELOAD, PROCESS, privilegios de escritura ni
acceso a tablas personales. information_schema expone los metadatos permitidos
por esos grants; la identidad de servidor usa variables de sólo lectura.
La máquina de exportación necesita acceso de red al origen; la red Docker interna
de pruebas no proporciona ese acceso. No conectar el contenedor MySQL de pruebas a
producción para obtenerlo.

Antes de exportar, DBA compara `SELECT @@hostname,@@server_id,VERSION();` y las
columnas/engines con el [inventario previo de sólo lectura](inventario-mysql-catalogo-wg.md).
Se completa `sourceIdentities`; no hay valores reales inferidos en las plantillas.
En MyISAM, SELECT puede mantener bloqueos de lectura; acordar ventana y revisar EXPLAIN
con DBA. Varios SELECT no garantizan una instantánea consistente si cambia el catálogo.
Sin índices o con errores/conversión/advertencias, detenerse y revisar; no reintentar en bucle.

```sh
# Futuro: lectura ERP productivo, sólo tras autorización de exportación.
umask 077
mysql --defaults-extra-file=/srv/private/erp-auditor.cnf \
  --protocol=TCP --host=192.168.10.7 --port=3306 --database=mdz3dstore \
  --batch --raw --skip-column-names --skip-auto-rehash --skip-force \
  --skip-reconnect --default-character-set=utf8mb4 \
  < /srv/private/wg-catalogo/sql/export-erp.sql \
  > /srv/private/wg-catalogo/erp.hex.tsv \
  2> /srv/private/wg-catalogo/erp.private.err || exit 1
```

El archivo generado incluye sólo SELECT y aserciones de sesión SET/PREPARE; no
contiene DDL/DML ni locks explícitos. Está acotado por SKU y clases, no por LIMIT
arbitrario que pudiera truncar relaciones. No es un backup. Revisar el error privado
sin publicarlo; no continuar si el cliente falló.

Sólo si se aprobaron `colorAttributeIds` y la identidad back, ejecutar aparte:

```sh
mysql --defaults-extra-file=/srv/private/back-auditor.cnf \
  --protocol=TCP --host=192.168.10.191 --port=3308 --database=we_tech_back \
  --batch --raw --skip-column-names --skip-auto-rehash --skip-force \
  --skip-reconnect --default-character-set=utf8mb4 \
  < /srv/private/wg-catalogo/sql/export-back.sql \
  > /srv/private/wg-catalogo/back.hex.tsv \
  2> /srv/private/wg-catalogo/back.private.err || exit 1
```

Perfil minorista sin puentes back: omitir el comando anterior y usar `-` como cuarto
argumento de las siguientes operaciones offline. Con puentes, sustituir `-` por
`/srv/private/wg-catalogo/back.hex.tsv`.

```sh
node /ruta/api-we-tech-v2/scripts/wg-catalogo-datos/pack.cjs review \
  /srv/private/wg-catalogo/policy.json /srv/private/wg-catalogo/erp.hex.tsv \
  - /srv/private/wg-catalogo/revision
```

Revisar privadamente `revision/review.json`: conjunto exacto, descripciones,
familias, atributos y colores sin datos personales, sin huérfanos ni duplicados.
El compilador bloquea referencias faltantes y entradas desconocidas; no rellena
valores ni corrige identificadores. No compartir el archivo completo como log.
Copiar sus hashes exactos a `approval.json` y establecer `importApproved=true`
únicamente tras aprobación del contenido por el responsable.

```sh
node /ruta/api-we-tech-v2/scripts/wg-catalogo-datos/pack.cjs compile \
  /srv/private/wg-catalogo/policy.json /srv/private/wg-catalogo/erp.hex.tsv \
  - /srv/private/wg-catalogo/approval.json /srv/private/wg-catalogo/carga
```

Se generan `20_data.approved.sql` y `manifest.json` (hash SQL, hashes de entrada y
conteos). Los directorios de salida deben ser nuevos: no hay borrado/sobrescritura
automática. HEX es codificación reversible, **no anonimización**; protegerlo igual
que los datos. Revisión/hash no equivalen a una firma ni impiden edición maliciosa.

## 5. Pasos futuros: identificar destino e importar

**Requiere autorización posterior de escritura local. No ejecutar ahora.** En Alpine,
usar un perfil de administración exclusivo del MySQL de pruebas, fuera de Git,
creado por el responsable. No reutilizar cuentas/credenciales productivas. El backend
jamás recibe este perfil. El cliente se ejecuta por socket dentro del contenedor
existente: no depende de un puerto publicado ni del host indicado en un .cnf.

```sh
docker exec mysql_wetech_prueba mkdir -m 700 /tmp/wg_catalogo_private
docker cp /srv/private/test-admin.cnf mysql_wetech_prueba:/tmp/wg_catalogo_private/admin.cnf
docker exec mysql_wetech_prueba chmod 600 /tmp/wg_catalogo_private/admin.cnf
docker exec mysql_wetech_prueba mysql \
  --defaults-extra-file=/tmp/wg_catalogo_private/admin.cnf \
  --protocol=SOCKET --host=localhost --batch --skip-force --skip-reconnect \
  --execute='SELECT @@server_uuid,@@hostname,VERSION(),@@socket,@@port; SHOW DATABASES;'
```

Contrastar UUID y hostname con el contenedor/volumen de pruebas bajo control del
operador. Comprobar imagen 8.0.46, red y ausencia de puertos sin volcar Env de Docker
ni credenciales. No basta el nombre de contenedor. Si aparece una base productiva,
detenerse. Fijar manualmente los valores verificados (no secrets):

```sh
WG_TEST_UUID='REEMPLAZAR_UUID_VERIFICADO'
WG_TEST_HOSTNAME='REEMPLAZAR_HOSTNAME_VERIFICADO'
```

Los guards exigen nombres test, UUID canónico y hostname exactos, MySQL 8.0.46 y
ausencia de schemas `mdz3dstore`/`we_tech_back`. DDL exige ambas bases vacías;
carga exige exactamente las doce tablas InnoDB permitidas, sin triggers, rutinas,
eventos ni FK entre schemas y sin ninguna fila previa. Sólo escriben nombres test
fijos. Se debe usar la cuenta administradora para que el inventario no oculte schemas.

```sh
# Futuro DDL; detenerse ante cualquier error.
docker exec -i mysql_wetech_prueba mysql \
  --defaults-extra-file=/tmp/wg_catalogo_private/admin.cnf \
  --protocol=SOCKET --host=localhost --database=mdz3dstore_test \
  --batch --skip-auto-rehash --skip-force --skip-reconnect --binary-mode \
  --init-command="SET @wg_catalogo_expected_uuid='$WG_TEST_UUID', @wg_catalogo_expected_hostname='$WG_TEST_HOSTNAME'" \
  < /srv/private/wg-catalogo/sql/10_schema.sql || exit 1

# Comparar esta huella con sqlSha256 del manifest aprobado antes de cargar.
sha256sum /srv/private/wg-catalogo/carga/20_data.approved.sql

# Futuro DML, una transacción para las dos bases.
docker exec -i mysql_wetech_prueba mysql \
  --defaults-extra-file=/tmp/wg_catalogo_private/admin.cnf \
  --protocol=SOCKET --host=localhost --database=mdz3dstore_test \
  --batch --skip-auto-rehash --skip-force --skip-reconnect --binary-mode \
  --init-command="SET @wg_catalogo_expected_uuid='$WG_TEST_UUID', @wg_catalogo_expected_hostname='$WG_TEST_HOSTNAME'" \
  < /srv/private/wg-catalogo/carga/20_data.approved.sql || exit 1
```

Nunca usar `--force`, SOURCE interactivo, reconexión automática, IGNORE, REPLACE o
desactivar los guards. El guard falla mediante PREPARE de una tabla inexistente
en information_schema; **su efecto de abortar depende de que el cliente batch pare
ante el primer error**. Una persona con privilegios de DBA puede editarlo: no es
una frontera frente a un administrador malicioso.

DDL no es atómico: un fallo puede dejar estructura parcial. No volver a ejecutar
ni borrar tablas automáticamente; revisar el error y autorizar un destino vacío
nuevo o su recuperación. Si falla la carga antes de COMMIT, al cerrar la conexión
se revierte la transacción InnoDB. No hay upsert, mezcla con filas previas ni borrado
de datos. Mantener la instancia sin otros escritores durante toda la preparación.

## 6. Validación posterior y cuentas SELECT (ambas pendientes)

```sh
docker exec -i mysql_wetech_prueba mysql \
  --defaults-extra-file=/tmp/wg_catalogo_private/admin.cnf \
  --protocol=SOCKET --host=localhost --database=mdz3dstore_test \
  --batch --skip-force --skip-reconnect --default-character-set=utf8mb4 \
  --init-command="SET @wg_catalogo_expected_uuid='$WG_TEST_UUID', @wg_catalogo_expected_hostname='$WG_TEST_HOSTNAME'" \
  < /srv/private/wg-catalogo/sql/30_validate.sql || exit 1
```

Criterios: exactamente doce tablas previstas, conteos iguales al manifest, ningún
huérfano ni dato extra, precios/stock NG vacíos y cero notas/presentación. Comparar
SKU exactos (incluyendo padres), familias y atributos propios/heredados con la
revisión aprobada. Verificar Peso Neto y Colores en variantes de filamento: el SQL
muestra candidatos sin peso/color para revisión, no asigna valores ficticios.
Verificar orden, hex simple/múltiple, grupo/activo/franja si se incluyeron puentes.
Revisar imagen NULL o URL pública aprobada contra política sin publicar URL completas
en evidencias. El SQL no descarga imágenes. Comprobar acentos y flags a través del
ORM posteriormente; la consulta SQL sola no certifica el ensamblado HTTP.

Después, DBA crea mediante su herramienta segura DOS cuentas nuevas, sin roles ni
privilegios, con contraseñas distintas generadas para pruebas:
`wg_catalogo_erp_ro` y `wg_catalogo_back_ro`. Restringir Host a IP/subred real de la
instancia backend dentro de la red Docker; no usar `%` ni asumir que es 192.168.10.100.
No se proporcionan CREATE USER con passwords ni se cambian usuarios existentes.
Confirmar plugin compatible con mysql2 y política TLS del entorno.

```sh
WG_TEST_READER_HOST='REEMPLAZAR_IP_O_SUBRED_DOCKER_APROBADA'
docker exec -i mysql_wetech_prueba mysql \
  --defaults-extra-file=/tmp/wg_catalogo_private/admin.cnf \
  --protocol=SOCKET --host=localhost --database=mdz3dstore_test \
  --batch --skip-force --skip-reconnect \
  --init-command="SET @wg_catalogo_expected_uuid='$WG_TEST_UUID', @wg_catalogo_expected_hostname='$WG_TEST_HOSTNAME', @wg_catalogo_reader_host='$WG_TEST_READER_HOST'" \
  < /srv/private/wg-catalogo/sql/40_select_grants.sql || exit 1
```

Ese SQL verifica identidad y cuentas sin privilegios, roles/proxy ni concesiones
dinámicas/rutinas; rechaza mandatory_roles. Sólo concede SELECT en la base test
correspondiente; sin GRANT OPTION, DML, DDL, FILE ni permisos globales. No es
reentrante y GRANT no es transaccional. Revisar SHOW GRANTS de cada cuenta nueva
privadamente después; comprobar su acceso SELECT desde la futura red del backend.
No probar un INSERT contra tablas de negocio para demostrar la denegación.

Los guiones bajos en nombres de schema son comodines en GRANT cuando
`partial_revokes=OFF`: el script los escapa y exige ese modo; no cambia la variable
global. Con otro modo, detenerse y adaptar la propuesta con DBA. **Compatibilidad
corregida y probada:** `scripts/wg-catalogo-prueba/safety.cjs` acepta el scope literal
escapado exacto y rechaza el scope con comodines sin escapar. Se probaron SHOW GRANTS
reales de MySQL 8.0.46 y acceso denegado a una base cuyo nombre coincidiría con `_`.
No se eliminan escapes ni se desactiva el preflight.

Configuración futura de la instancia aislada:

```dotenv
DB_HOST=mysql_wetech_prueba
DB_PORT=3306
DB_NAME=mdz3dstore_test
BACK_DB_HOST=mysql_wetech_prueba
BACK_DB_PORT=3306
BACK_DB_NAME=we_tech_back_test
```

Usar las dos cuentas nuevas en los campos de usuario/contraseña indicados por
la [guía de instancia](validacion-real-catalogo-wg.md), en archivos privados.
La red interna da acceso a MySQL pero por sí sola no da salida a WG: el backend de
validación necesitará salida explícitamente aprobada a WG PRUEBA, conservando MySQL
sin puertos publicados. No usar host network ni la red/conexiones de backend_prod
como atajo. No arrancar el backend ni activar lecturas WG en este procedimiento.
Mantener los bloqueos de mantenimiento/ERP y `CATALOGO_AUTH_ME=false` de la guía.

## 7. Aprobaciones y límites antes de ejecutar

1. Aprobar la cohorte y clases, contenido comercial sin datos personales, URLs y
   extras de colores. El perfil vacío back es suficiente para iniciar el ensayo
   minorista, pero no acredita fidelidad visual completa.
2. Obtener metadatos reales de origen: columnas, charset/collation, engine, índices,
   versión, hostname/server_id y disponibilidad multihex. DDL derivado del ORM es
   una propuesta, no una copia certificada del esquema real.
3. Autorizar por separado SELECT productivos y su impacto; cuentas auditoras,
   canal seguro y cliente compatible con MySQL 5.5. Este turno no autorizó conexión.
4. Herramientas y guards ya se probaron en MySQL descartable con datos ficticios:
   UUID erróneo, schema productivo ficticio presente, base no vacía, error a mitad
   de carga, NULL/BIT, acentos, colisiones y referencias faltantes. Ver informe.
   Sigue pendiente confirmar charset/esquema reales del origen 5.5; no se accedió a él.
5. Autorizar DDL/DML exclusivamente test y aprobar hashes antes de la importación.
   Registrar UUID/hostname, hashes, conteos y resultados sin secretos ni cuerpos completos.
6. Autorizar creación de cuentas SELECT y configuración/red de la futura instancia
   separadamente. No entregar perfiles de origen o administración al backend.
7. Luego comprobar arranque de AppModule y endpoints permitidos con las doce tablas.
   Si aparece otra dependencia, detenerse e inventariarla; no copiar por defecto
   tablas personales/financieras ni habilitar jobs. La cobertura mínima se deduce
   del código, todavía no está demostrada por un arranque real.

La cohorte parcial no valida cobertura del catálogo completo ni paginación WG.
La aprobación final exige después respuestas reales GET WG, ensamblado correcto
por SKU, moneda/precio/disponibleWeb, caché y las pruebas de la guía existente.
No se modifica Web-WeTECH, checkout, pagos, stock, producción ni contratos WG.
