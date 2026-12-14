# Inventario MySQL de solo lectura previo al catalogo WG

Preparado el 11/12/2026. **Procedimiento manual: no se ejecuto ninguna conexion,
consulta, backup, restauracion, migracion o creacion de cuentas.** No se conocen
todavia versiones, permisos ni bases de prueba existentes.

## 1. Destinos de produccion conocidos

| Rol | Conexion TCP informada | Base productiva |
| --- | --- | --- |
| ERP | 192.168.10.7:3306 | mdz3dstore |
| Back | 192.168.10.191:3308 | we_tech_back |

Se usan SOLO como origen del inventario manual de metadatos autorizado. No poner
estos pares conexion/base en DB_* o BACK_DB_* de wetech_catalogo_prueba. Este
procedimiento no prueba que el servidor MySQL sea el mismo que utiliza la API WG:
son conexiones y responsabilidades distintas.

Hacerlo desde el servidor 192.168.10.100, o repetir alli despues de una prueba
desde el escritorio: alcanzar MySQL desde Windows no prueba acceso desde Docker.
Reservar una ventana tranquila y ejecutar cada consulta una vez. No lanzar
escaneos, COUNT(*) completos, ANALYZE, CHECK TABLE o consultas de datos personales.

## 2. Conectividad TCP sin credenciales

En Windows/PowerShell, si es el equipo desde el que se comprobara acceso:

```powershell
Test-NetConnection -ComputerName 192.168.10.7 -Port 3306 -InformationLevel Detailed
Test-NetConnection -ComputerName 192.168.10.191 -Port 3308 -InformationLevel Detailed
```

Desde Linux en 192.168.10.100, si tiene netcat:

```bash
nc -z -v -w 5 192.168.10.7 3306
nc -z -v -w 5 192.168.10.191 3308
```

Una alternativa desde un contenedor temporal Node 20, sin montar nada ni tocar
backend_prod (usar la imagen ya disponible; si no, coordinar su obtencion):

```bash
docker run --rm --pull=never node:20-alpine node -e '
const net = require("node:net");
for (const [host, port] of [["192.168.10.7", 3306], ["192.168.10.191", 3308]]) {
  const socket = net.createConnection({ host, port });
  socket.setTimeout(5000);
  socket.once("connect", () => { console.log(host + ":" + port + " TCP accesible"); socket.end(); });
  socket.once("timeout", () => { console.log(host + ":" + port + " timeout"); socket.destroy(); process.exitCode = 1; });
  socket.once("error", () => { console.log(host + ":" + port + " no accesible"); process.exitCode = 1; });
}'
```

TCP accesible no verifica usuario, version, cifrado, esquema ni permisos. La
sonda puede generar un registro de conexion abortada porque no autentica; no
repetirla en bucle. No abrir reglas de firewall ni reiniciar servicios aqui.

## 3. Sesiones MySQL para el inventario

Usar una cuenta de auditoria propia YA autorizada, preferentemente de solo
lectura, o pedir al DBA que ejecute los mismos SELECT/SHOW en su sesion segura.
Si no existe acceso de auditoria, detenerse: este procedimiento no crea cuentas.
No leer/copiar el .env de backend_prod ni reutilizar sus passwords en archivos.

Con cliente MySQL 8.x, CA MySQL y certificados compatibles con el servidor:

```bash
mysql --protocol=TCP --host=192.168.10.7 --port=3306 --user=USUARIO_AUDITOR_ERP --password --connect-timeout=5 --skip-auto-rehash --skip-reconnect --ssl-mode=VERIFY_IDENTITY --ssl-ca=/RUTA_PRIVADA/ca-mysql-erp.crt
mysql --protocol=TCP --host=192.168.10.191 --port=3308 --user=USUARIO_AUDITOR_BACK --password --connect-timeout=5 --skip-auto-rehash --skip-reconnect --ssl-mode=VERIFY_IDENTITY --ssl-ca=/RUTA_PRIVADA/ca-mysql-back.crt
```

Ejecutar una sesion cada vez. Sustituir nombres de auditor y rutas por valores
aprobados; `--password` SIN valor solicita la clave de forma interactiva. No
usar --password=..., MYSQL_PWD, capturas de credenciales o scripts con claves.
No se indica una base por defecto para empezar con metadatos.

Estas CA son de MySQL: no asumir que ca-local.crt de WG sirve para estos hosts.
Si MySQL es antiguo, no soporta ese cliente/TLS o el certificado no cubre su IP,
detenerse y pedir al DBA cliente/canal seguro compatible. No resolverlo bajando
VERIFY_IDENTITY a PREFERRED/DISABLED o desactivando validacion. No se cambia
configuracion de MySQL para poder auditarlo.

### Identidad y version, en CADA sesion

```sql
SELECT NOW() AS observado_en,
       VERSION() AS version_mysql,
       @@version_comment AS distribucion,
       @@hostname AS hostname_mysql,
       @@server_id AS server_id,
       @@port AS puerto_interno,
       DATABASE() AS base_seleccionada,
       CURRENT_USER() AS cuenta_efectiva,
       USER() AS conexion_origen;

SHOW VARIABLES WHERE Variable_name IN
  ('server_uuid', 'read_only', 'super_read_only', 'lower_case_table_names',
   'character_set_server', 'collation_server', 'sql_mode', 'event_scheduler');

SHOW SESSION STATUS LIKE 'Ssl_cipher';
```

SHOW omite variables inexistentes: no consultar @@server_uuid directamente en
un servidor 5.5. La version 5.5 mencionada en documentos anteriores NO se da por
confirmada para la conexion actual. read_only=ON tampoco prueba aislamiento ni
que una cuenta privilegiada no pueda escribir.

El puerto TCP publicado 3308 puede corresponder a @@port=3306 dentro de Docker:
registrar ambos, no considerarlo por si solo un error. La confirmacion privada
del arnes compara el puerto INTERNO devuelto por MySQL.

## 4. Bases visibles y candidatas reutilizables

```sql
SHOW DATABASES;

SELECT SCHEMA_NAME, DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME
FROM information_schema.SCHEMATA
WHERE SCHEMA_NAME NOT IN ('mysql','information_schema','performance_schema','sys')
ORDER BY SCHEMA_NAME;

SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, ENGINE
FROM information_schema.TABLES
WHERE TABLE_SCHEMA NOT IN ('mysql','information_schema','performance_schema','sys')
  AND TABLE_NAME IN
    ('stk_item','stk_precio','bas_moneda','stk_existencia','stk_familia',
     'stk_deposito','stk_atributo','stk_atributo_nodo','stk_atributo_arbol',
     'stk_atributo_color_hex','colors','color_groups','ecommerce_usuario',
     'pedido','pedido_item','erp_outbox')
ORDER BY TABLE_SCHEMA, TABLE_NAME;
```

No buscar solo nombres con test/prueba: no son evidencia de aislamiento y una
copia puede tener otro nombre. Una cuenta ve solo las bases autorizadas; que
no aparezcan otras NO demuestra que no existan. En ese caso pedir al DBA un
inventario de metadatos, sin ampliar privilegios desde esta herramienta.

Para CADA candidata, cambiar REEMPLAZAR_CANDIDATA por el nombre aprobado. Estos
bloques siguen siendo solo lectura y no seleccionan filas de negocio:

```sql
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT,
       COLUMN_KEY, CHARACTER_SET_NAME, COLLATION_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'REEMPLAZAR_CANDIDATA'
  AND TABLE_NAME IN
    ('stk_item','stk_precio','bas_moneda','stk_existencia','stk_familia',
     'stk_deposito','stk_atributo','stk_atributo_nodo','stk_atributo_arbol',
     'stk_atributo_color_hex','colors','color_groups','ecommerce_usuario')
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = 'REEMPLAZAR_CANDIDATA'
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;

SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_SCHEMA,
       REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = 'REEMPLAZAR_CANDIDATA'
  AND REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT TABLE_NAME, SECURITY_TYPE, IS_UPDATABLE
FROM information_schema.VIEWS
WHERE TABLE_SCHEMA = 'REEMPLAZAR_CANDIDATA';

SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, EVENT_MANIPULATION, ACTION_TIMING
FROM information_schema.TRIGGERS
WHERE TRIGGER_SCHEMA = 'REEMPLAZAR_CANDIDATA';

SELECT ROUTINE_NAME, ROUTINE_TYPE, SECURITY_TYPE
FROM information_schema.ROUTINES
WHERE ROUTINE_SCHEMA = 'REEMPLAZAR_CANDIDATA';

SELECT EVENT_NAME, STATUS
FROM information_schema.EVENTS
WHERE EVENT_SCHEMA = 'REEMPLAZAR_CANDIDATA';
```

No exportar definiciones/cuerpos de vistas, rutinas, triggers o eventos a logs.
Si hay objetos ocultos por permisos, marcar revision DBA pendiente. Una vista
SQL SECURITY DEFINER o una funcion invocada por ella puede acceder fuera de la
copia; revisar privadamente sus dependencias antes de reutilizarla. No se ha
comprobado que exista ese problema: es una condicion a descartar. Para el
ensayo minimo exigir tablas BASE TABLE y ninguna referencia a produccion.

### Comprobar si hay datos sin exponerlos (solo candidata ya acreditada)

Por ejemplo, para una candidata ERP; sustituir el esquema entre backticks:

```sql
SELECT EXISTS(SELECT 1 FROM `REEMPLAZAR_CANDIDATA`.`stk_item` LIMIT 1) AS tiene_items,
       EXISTS(SELECT 1 FROM `REEMPLAZAR_CANDIDATA`.`stk_atributo` LIMIT 1) AS tiene_atributos,
       EXISTS(SELECT 1 FROM `REEMPLAZAR_CANDIDATA`.`stk_atributo_nodo` LIMIT 1) AS tiene_asignaciones;
```

No ejecutar si faltan esas tablas. EXISTS no es una auditoria de integridad:
solo acredita al menos una fila. No hacer SELECT * de clientes, usuarios, pedidos,
outbox, comprobantes o fotos. No se necesita revisar datos personales para este inventario.

## 5. Permisos sin mostrar passwords ni hashes

Primero registrar CURRENT_USER(). Para cuentas de auditor con nombres/hosts
simples, los siguientes filtros identifican su GRANTEE sin escribirlo a mano:

```sql
SELECT GRANTEE, PRIVILEGE_TYPE, IS_GRANTABLE
FROM information_schema.USER_PRIVILEGES
WHERE GRANTEE = CONCAT(QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',1)),
                      '@', QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',-1)))
ORDER BY PRIVILEGE_TYPE;

SELECT GRANTEE, TABLE_SCHEMA, PRIVILEGE_TYPE, IS_GRANTABLE
FROM information_schema.SCHEMA_PRIVILEGES
WHERE GRANTEE = CONCAT(QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',1)),
                      '@', QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',-1)))
ORDER BY TABLE_SCHEMA, PRIVILEGE_TYPE;

SELECT GRANTEE, TABLE_SCHEMA, TABLE_NAME, PRIVILEGE_TYPE, IS_GRANTABLE
FROM information_schema.TABLE_PRIVILEGES
WHERE GRANTEE = CONCAT(QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',1)),
                      '@', QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',-1)))
ORDER BY TABLE_SCHEMA, TABLE_NAME, PRIVILEGE_TYPE;

SELECT GRANTEE, TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, PRIVILEGE_TYPE, IS_GRANTABLE
FROM information_schema.COLUMN_PRIVILEGES
WHERE GRANTEE = CONCAT(QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',1)),
                      '@', QUOTE(SUBSTRING_INDEX(CURRENT_USER(),'@',-1)))
ORDER BY TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, PRIVILEGE_TYPE;
```

Solo si VERSION confirma MySQL 8.x, ejecutar tambien:

```sql
SELECT CURRENT_ROLE() AS roles_activos;
```

No ejecutar CURRENT_ROLE en 5.5. Las vistas de privilegios no prueban todos los
permisos heredados por roles o concedidos via objetos DEFINER. Si hay roles o
visibilidad insuficiente, pedir al DBA evaluacion privada de permisos efectivos.
No consultar mysql.user, authentication_string, Password ni mostrar SHOW GRANTS:
en servidores antiguos su salida puede incluir hashes de autenticacion. El arnes
si utiliza SHOW GRANTS internamente, pero no imprime su contenido.

Nunca comprobar permisos intentando INSERT/UPDATE/DELETE. La cuenta usada para
inventariar no tiene que ser la futura cuenta del catalogo; no copiar sus claves.

## 6. Datos minimos segun el codigo actual

| Alcance | Tablas | Datos requeridos/propuestos |
| --- | --- | --- |
| Catalogo hibrido minorista | stk_item | SKU reales coincidentes con WG; padres, grupo/subgrupo, visible, familia y metadatos comerciales aprobados |
| Agrupacion y selectores | stk_atributo, stk_atributo_nodo | Atributos propios y heredados de los SKU/padres: Marca, Material, Linea, Origen, Peso Neto, Colores, Grupo Web y clasificaciones usadas |
| Relaciones consultadas al armar NG | stk_precio, bas_moneda, stk_existencia, stk_familia | Estructura compatible obligatoria. Precios y stock NG no son autoridad de salida; sus tablas pueden quedar sin filas para este GET si las relaciones lo permiten. Familias: conservar referencias usadas o preparar metadatos sin referencias rotas |
| Integridad del esquema seleccionado | stk_atributo_arbol, stk_deposito y tablas referenciadas | Mantener estructura y cierre de claves foraneas si existen; no asumir que todas requieren filas o se consultan directamente |
| Visual anonimo: /colors y /color-groups | ERP stk_atributo_color_hex; back colors, color_groups | Hex/orden de colores y puentes/grupos comerciales seleccionados; pueden ser minimos, sin informacion personal |
| API mayorista, etapa adicional | back ecommerce_usuario | Solo identidad Clerk de prueba aprobada y campos minimos validos; ningun usuario real de cliente por defecto |
| AppModule completo, tareas bloqueadas | pedido, pedido_item, erp_outbox y demas entidades de modulos importados | No requieren datos de negocio para catalogo. Es recomendable estructura vacia compatible para la instancia completa; no afirmar que todas se consultan al arrancar |

La conexion back es obligatoria en el arranque actual aunque el GET minorista no
lea usuarios/pedidos. TypeORM tiene autoLoadEntities=true y synchronize=false;
no creara las tablas faltantes. Estructura cargada como entidad no equivale a
tabla consultada en la ruta. Validar el subconjunto preparado tras su autorizacion.

Evidencia: StkItemService.getCatalogo (linea 515) consulta item con precios/moneda,
existencias y familia, y fetchAtributosEnBloque consulta nodos/atributos propios y
del padre. WgCatalogoService.leer (linea 59) usa ese armado como metadatos y luego
sustituye precios/stock. ColorsService.findAll (linea 138) lee puentes y grupos.
MayoristaGuard consulta ecommerce_usuario. No se necesita copiar vta_cliente,
ventas, cobros, contabilidad, reservas, pagos, comprobantes adjuntos o outbox con payloads.

## 7. Propuesta para preparar copias DESPUES de autorizacion

Prioridad: reutilizar una copia acreditada sin datos personales y compatible.
Si no existe, preparar instancia(s) MySQL separadas de produccion, preferiblemente
con recursos/red propios. Dos esquemas de prueba pueden compartir esa instancia
aislada; no confundirla con la base usada por la API WG PRUEBA.

Plan posterior, NO ejecutado y sin comandos de escritura en este documento:

1. Aprobar version del destino, nombres, ubicacion, capacidad, cuentas y metodo
   de extraccion. Revisar motores, collations, SQL_MODE, fechas y tipos legacy;
   copiar de MySQL 5.5 a 8 no es una compatibilidad garantizada. No actualizar
   produccion ni importar estructuras con DEFINER/objetos activos a ciegas.
   No copiar los esquemas de sistema mysql/sys/information_schema/performance_schema,
   cuentas, privilegios ni archivos de configuracion de produccion.
2. Preparar estructura de tablas aprobada y compatible, sin eventos, rutinas,
   triggers o vistas que consulten/escriban produccion. Sin migracion automatica
   de la aplicacion ni replicacion a produccion. DDL/extraccion requieren su
   autorizacion aparte: no se suministra ni ejecuta mysqldump en esta etapa.
3. Poblar con un subconjunto comercial autorizado que coincida con SKU WG reales:
   varias variantes/pesos/colores, sin stock y comprometido/colchon segun WG,
   moneda/listas y padres completos. No inventar SKU como si existieran en WG.
   Una seleccion inicial sirve para integracion focalizada, no para certificar
   la cobertura completa de 1445 items. Expandir cobertura aprobada despues.
4. Conservar SKU, IDs/padres/atributos y relaciones necesarios para comparar.
   No anonimizarlos rompiendo el cruce por ID. Omitir o sanear notas libres,
   observaciones y fotos que puedan contener datos de clientes; usar imagenes
   publicas aprobadas o placeholders, registrando esa limitacion visual.
   No copiar passwords, tokens, claves API, sesiones, direcciones ni documentos.
5. En back, copiar solo metadatos comerciales de color cuando hagan falta.
   Mantener vacias tablas de pedidos/pagos/outbox/usuarios; si luego se autoriza
   mayorista, usar usuario Clerk de prueba y datos sinteticos, sin copiar la base
   de clientes. No restaurar PII para anonimizarla despues dentro del entorno de prueba.
6. Con el administrador del destino, crear POSTERIORMENTE cuentas nuevas,
   passwords propios y permisos SELECT SOLO sobre cada esquema de prueba, sin
   GRANT OPTION, permisos globales, EXECUTE, FILE, roles heredados o DML. Limitar
   origen al host/NAT de pruebas confirmado; no asumir que @'%' es necesario.
   La cuenta que prepare datos nunca debe ser la cuenta del backend de prueba.
7. Guardar nuevas credenciales solo en archivos privados fuera de Git/contexto
   Docker. Registrar identidad y permisos del destino con este inventario y
   completar confirmacion.json; solo entonces autorizar arranque del ensayo.

Si aparecen bases _test/_prueba sobre los servidores productivos, son candidatas,
no destinos aprobados: DBA debe acreditar contenido, referencias, permisos y
riesgo de recursos compartidos. Se prefiere separacion fisica/instancia propia.
No configurar la aplicacion contra las bases productivas ni siquiera para
probar los bloqueos. Consultarlas aqui para inventario de metadatos es otra operacion.

## 8. Resultado que debe registrar el operador

- Conexion examinada (host/puerto cliente) e identidad/version MySQL interna.
- Cuenta efectiva, cifrado, alcance de privilegios y limitaciones de visibilidad.
- Candidatas encontradas, tablas BASE TABLE, compatibilidad y referencias externas.
- Datos comerciales disponibles, origen/antiguedad y tratamiento de datos personales.
- Clasificacion: REUTILIZABLE TRAS APROBACION / REQUIERE PREPARACION / NO ACREDITADA.
- Incognitas pendientes y aprobacion del DBA antes de crear o poblar destinos.

Conservar ese inventario en un lugar privado sin claves/hashes ni filas personales.
Al terminar cada sesion MySQL: `quit`. No hay rollback: no se ejecutan escrituras.

## 9. Limites del verificador actual y siguiente paso

Revisados serve.cjs y safety.cjs: comparan identidad esperada y rechazan grants
de escritura cuando CATALOGO_AUTH_ME=false. No descubren copias automaticamente,
no tienen blacklist de los pares productivos anteriores y no auditan definiciones
de vistas, triggers, rutinas o eventos. El registro privado es una confirmacion
operativa, no prueba automatica de aislamiento. No llenarlo por suposicion.

Para esta preparacion mantener CATALOGO_AUTH_ME=false y ambas cuentas SELECT.
GET /auth/me intenta INSERT IGNORE y es incompatible con ese objetivo; no se
habilita ni se concede INSERT. El API mayorista directo puede probarse despues
con una sesion legitima sin usar /auth/me. React autenticado queda pendiente de
resolver ese acceso en otro alcance, conservando el formato sin centavos.

No se modifico codigo del verificador ni de la aplicacion. El proximo paso es
que el operador/DBA ejecute este inventario de solo lectura, revise resultados
y elija un destino acreditado. La creacion de cuentas, preparacion de datos y
arranque de contenedores quedan fuera de esta autorizacion.
