# Primera inspección manual NG: sólo metadatos

Preparado el 11/12/2026. **Consultas preparadas, no ejecutadas.** No se verificó
todavía el servidor real. Esta etapa no exporta filas ni carga bases test. Las 77
pruebas previas cubren herramientas anteriores con datos ficticios; no prueban
este SQL nuevo ni la compatibilidad real con MySQL 5.5.

Son **10 tablas ERP**, no 12 en mdz3dstore. Las otras dos, colors/color_groups,
pertenecen a back (192.168.10.191:3308/we_tech_back según el inventario previo).
Su inspección es opcional si el primer ensayo omite puentes/grupos de colores.

## 1. Cliente y acceso autorizado

Desde una máquina autorizada, sin usar backend_prod:

```sh
mysql --version
```

DBA proporciona un perfil de auditoría propio fuera de Git, con permisos 0600 o
ACL equivalente, cuenta SELECT autorizada y configuración TLS/CA de MySQL. No
copiar .env, passwords ni certificados de backend_prod. No mostrar el perfil.
Los comandos siguientes suponen cliente MySQL 8 y CA en el perfil, con certificado
válido para la IP destino. ca-local.crt de WG no se supone válido para MySQL.

Si faltan acceso o TLS compatible con MySQL 5.5, detenerse: DBA debe proporcionar
un cliente/canal seguro compatible. No bajar VERIFY_IDENTITY, usar PREFERRED/DISABLED,
ampliar permisos ni cambiar el servidor para que pase.

## 2. Identidad, versión y cifrado

El archivo de opciones debe ser la primera opción del cliente:

```sh
mysql --defaults-extra-file=/ruta/privada/erp-auditor.cnf \
  --protocol=TCP --host=192.168.10.7 --port=3306 --database=mdz3dstore \
  --connect-timeout=5 --skip-auto-rehash --skip-reconnect --skip-force \
  --ssl-mode=VERIFY_IDENTITY --batch \
  --execute="SELECT VERSION() AS version_mysql, @@version_comment AS distribucion, @@hostname AS hostname, @@server_id AS server_id, @@port AS puerto_interno, DATABASE() AS esquema; SHOW SESSION STATUS LIKE 'Ssl_cipher'; SHOW VARIABLES WHERE Variable_name IN ('character_set_server','collation_server','character_set_client','character_set_connection','character_set_results','collation_connection','lower_case_table_names','sql_mode');"
```

Verificar con DBA hostname/server_id esperados, versión exacta 5.5.x, esquema
mdz3dstore y cifrado no vacío. No inferir identidad sólo de IP/puerto. Registrar esos
valores para sourceIdentities sin habilitar exportApproved. No usar @@server_uuid,
super_read_only ni SET TRANSACTION READ ONLY como requisitos de MySQL 5.5.

## 3. Estructura de las diez tablas ERP

Después de revisar la identidad, ejecutar una vez desde la raíz del repo en
shell POSIX, en ventana tranquila:

```sh
mysql --defaults-extra-file=/ruta/privada/erp-auditor.cnf \
  --protocol=TCP --host=192.168.10.7 --port=3306 --database=mdz3dstore \
  --connect-timeout=5 --skip-auto-rehash --skip-reconnect --skip-force \
  --ssl-mode=VERIFY_IDENTITY --default-character-set=utf8mb4 --batch \
  < scripts/wg-catalogo-datos/50_inspeccionar-metadatos.sql
```

En PowerShell: abrir una sesión con los mismos argumentos y pegar los SELECT/SHOW
del archivo tras comprobar identidad; no usar `<` de PowerShell. El archivo sólo
consulta information_schema y constantes; no lee filas comerciales, cuerpos de
triggers, passwords ni mysql.*. Muestra presencia/tipo/engine/collation, columnas,
NULL/default, longitudes, precisión/escala, índices, PK/UNIQUE/FK y nombres de triggers.
La prueba constante debe dar C3B1 para ñ y 31 para BIT 1, sin warnings; no demuestra
que los textos reales estén bien codificados.

Cuenta SELECT mínima para futura exportación: stk_item, stk_familia, stk_atributo,
stk_atributo_nodo; multihex sólo si se aprueba. DBA debe tener visibilidad de las
otras estructuras o ejecutar él el inventario: no visible no equivale a ausente.
No pedir SHOW GRANTS para compartir su salida: en 5.5 puede incluir hashes de
password. DBA confirma privadamente permisos sin escritura, FILE ni administración.
No probar DML para demostrar denegación ni conceder privilegios en esta etapa.

## 4. Comparación y puntos de parada

Comparar resultados con [10_schema.sql](../scripts/wg-catalogo-datos/10_schema.sql)
y [la guía de preparación](preparacion-datos-catalogo-wg.md).

| Control | Resultado necesario / diferencia a revisar |
|---|---|
| Tablas de datos | Familia, item, atributo y nodo visibles y BASE TABLE; columnas del exportador presentes; no sustituir por vistas |
| Item | id/familia/id_padre hasta 20 caracteres; descripción hasta 2048; grupo/subgrupo hasta 50; visible/is_padre compatibles |
| Familia | id hasta 20; descripción hasta 50 |
| Atributo | id hasta 10; nombre hasta 30; clase hasta 20; grupos/subgrupos hasta 50; color hasta 11; orden INT |
| Nodo | arbol hasta 20, camino hasta 64, atributo/atributo_padre hasta 10; PK propuesta (arbol,camino) |
| Índices | id de item/familia/atributo; índice que empiece por nodo.arbol; revisar orden, prefijos y UNIQUE; hex por atributo_id si se usa |
| Relaciones | item.familia→familia.id; item.id_padre→item.id; nodo.arbol→item.id; nodo.atributo/atributo_padre→atributo.id; hex.atributo_id→atributo.id |
| FK ausentes | MyISAM/relaciones lógicas pueden no declararlas; no demuestra huérfanos ni integridad: se revisarán sobre cohorte aprobada |
| Flags | Destino visible BIT(1), is_padre TINYINT; distinguir NULL, 0 y 1 y su representación binaria |
| Codificación | Origen posiblemente latin1/utf8 frente a utf8mb4_unicode_ci; revisar charset por columna, binarios, case/acentos y colisiones potenciales |
| Tipos/longitudes | Columna ausente, mayor longitud, UNSIGNED/BIGINT o flags distintos requieren decisión explícita; no truncar ni normalizar |
| Sólo estructura | precio/moneda/existencia/depósito/árbol no llevan filas: registrar diferencias, sin exigir migrar fechas/defaults/datos históricos |
| Motor | MyISAM puede bloquear escritores con SELECT y no da snapshot transaccional; acordar ventana, sin LOCK TABLES/ANALYZE/CHECK TABLE/COUNT global |
| Cliente/versión | MySQL 5.5 antiguo puede rechazar TLS actual; utf8mb4 requiere 5.5.3+; si falla, detenerse y consultar DBA |

Estas son incompatibilidades **potenciales**, no hallazgos comprobados del origen.
Metadatos no detectan huérfanos reales, flags fuera de dominio, contenido demasiado
largo, padres multinivel, colisiones entre filas o texto ya mal codificado. Esas
consultas por SKU corresponden a un paso posterior autorizado, sin escanear ahora
todo el catálogo. Los índices ausentes se registran; no se agregan al origen.

Si no existe multihex, registrar y mantener includeColorExtras=false y su tabla
test vacía. Si falta otra estructura, confirmar con DBA si faltan permisos o difiere
el esquema. No crear nada ni ejecutar SELECT exportadores antes de resolverlo.

## 5. Back opcional y muestra pendiente de aprobación

Sólo si se decide revisar extras de colores: repetir primero el comando de identidad
con perfil back independiente, host 192.168.10.191, puerto 3308 y base we_tech_back.
Registrar su versión real, sin suponer 5.5. Luego:

```sh
mysql --defaults-extra-file=/ruta/privada/back-auditor.cnf \
  --protocol=TCP --host=192.168.10.191 --port=3308 --database=we_tech_back \
  --connect-timeout=5 --skip-auto-rehash --skip-reconnect --skip-force \
  --ssl-mode=VERIFY_IDENTITY --default-character-set=utf8mb4 --batch \
  < scripts/wg-catalogo-datos/50_inspeccionar-metadatos.sql
```

Se esperan colors (id,stk_atributo_id,color_group_id,active,franja_horizontal) y
color_groups (id,name,hex,sort_order), además de columnas ORM de estructura.
Relación local color_group_id→color_groups.id y vínculo lógico stk_atributo_id→ERP,
sin FK entre conexiones. No consultar ecommerce_usuario ni otras tablas personales.

Propuesta de **8–10 SKU** desde un listado comercial público/ya aprobado por Gabriel.
No se leyó ninguno del ERP ni se inventaron IDs:

| Caso | SKU reales por completar y aprobar |
|---|---|
| Dos variantes del mismo padre, colores distintos | Pendientes: 2 |
| Otro material y otra marca/línea/origen | Pendientes: 1–2 |
| Otro peso neto | Pendiente: 1 |
| Color múltiple/franja, si existe | Pendiente: 1 |
| Vendible sin padre / otra familia | Pendiente: 1 |
| Visible con disponibleWeb cero | Pendiente: 1, a confirmar en WG PRUEBA |
| No visible o discontinuado | Pendiente: 1, a confirmar en WG PRUEBA |

Confirmar presencia exacta en WG PRUEBA en su etapa autorizada; no inferir
disponibleWeb de stock NG. Padres se agregan al cierre, no como variantes vendibles.
Seleccionar URL públicas revisadas sin consultar BLOB foto. Mantener
exportApproved=false, commercialTextReviewedNoPersonalData=false y sin aprobación
de hashes de carga hasta tener las autorizaciones correspondientes.

**Antes de autorizar exportación:** identidad/versión/TLS confirmados, inventario
visible y revisado, columnas/índices suficientes, diferencias resueltas, ventana
acordada y cohorte/clases aprobadas. Guardar metadatos privadamente; compartir sólo
resultados necesarios, nunca perfiles, passwords ni grants completos. No ejecutar
pack prepare/export/compile, mysqldump ni los SQL 10/40 contra estos orígenes.
