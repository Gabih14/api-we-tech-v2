# Revalidación del perfil mínimo contra NG 5.5.62

11/12/2026. **97 pruebas aprobadas, 0 fallos, 0 omitidas.** Esta es la revisión
vigente posterior a las 77 pruebas iniciales y al hallazgo de UNIQUE faltantes.
Sólo se modificaron herramientas aisladas y documentación. No hubo conexiones
productivas, cambios en Alpine, exportaciones reales, commits, push ni deploy.

## Evidencia real disponible

Se leyó como texto `C:\Users\gabit\Desktop\estructura-ng-catalogo.sql`, proporcionado
por Gabriel, con estructuras de diez tablas y servidor 5.5.62. No se ejecutó el dump
ni se copió a Git. Su codificación es UTF-16LE con BOM; se decodificó antes de comparar.
El dump contiene DROP TABLE y desactivaciones de comprobaciones: **no usarlo como
script de preparación/importación**. El destino se crea sólo con el DDL aislado aprobado.

La [comparación columna por columna](comparacion-columnas-ng-catalogo-wg.md) incluye
la huella SHA256 de ese archivo y las 113 columnas del origen: 72 conservadas y
41 omitidas. Tras las correcciones hay **cero diferencias pendientes entre las 72
columnas comunes** en tipo/longitud, NULL, default y AUTO_INCREMENT. Se normalizan
sólo anchos de visualización INT/TINYINT y defaults numéricos equivalentes.
No se afirma que el perfil sea una réplica completa del ERP.

## Correcciones aplicadas

- `10_schema.sql`: UNIQUE completos `(atributo_id,orden)` y `(atributo_id,hex)`.
- `pack.cjs`: rechaza ambos duplicados antes de generar carga; orden comparado con
  BigInt (`0`, `00` y `-0` no eluden unicidad). Reconoce equivalencias ASCII y espacios
  finales. No intenta reproducir toda la collation Unicode en JavaScript: los UNIQUE
  del motor son la autoridad final y no se usa IGNORE/REPLACE para resolver conflictos.
- `00_guard.sql`: exige los dos UNIQUE, sin prefijos parciales, y PK exclusiva
  `stk_item(id)` antes de cualquier carga. Un índice no único no los sustituye.
- `30_validate.sql`: comprueba grupos duplicados por ambas combinaciones bajo la
  collation del motor y muestra índices/PK para inspección posterior.
- `10_schema.sql`: corrige `stk_deposito.lote_existencia` de VARCHAR(11) a
  TINYINT(1) NULL DEFAULT 0, según el dump real.
- Defaults alineados: item.visible b'1', item.is_padre 0; IDs de atributo/árbol,
  arbol/camino de nodo, lista/item de precio e item/depósito de existencia con
  DEFAULT ''. El exportador sigue enviando valores explícitos, preserva NULL y
  rechaza identificadores vacíos; no rellena referencias con esos defaults.

No se añadió `stk_item.orden`. La PK(id) se conserva, y se comprobó además en
information_schema durante las pruebas. El dump confirma PK(id) en el origen:
el índice (orden,id) ya no es la única evidencia disponible sobre acceso por SKU.

## Comparación de las diez tablas: claves e índices

| Tabla | Columnas conservadas / omitidas | Claves y diferencias del perfil |
|---|---|---|
| stk_item | 12 / 28 | PK(id), índices grupo/subgrupo/id_padre y FK familia con índice implícito. Omitidos orden/id y las FK hacia grupo/subgrupo/rubro/formulas; sin FK física id_padre, cierre lógico validado por pack |
| stk_familia | 7 / 0 | PK(id), tipos/defaults iguales |
| stk_atributo | 9 / 0 | PK(id); se añade índice clase usado por catálogo, se omiten índices/FK de grupo/subgrupo del ERP completo |
| stk_atributo_nodo | 4 / 0 | PK(arbol,camino), índices atributo/atributo_padre. Se omiten FK físicas; se valida cierre de atributos y árboles de SKU/padres para este catálogo |
| stk_atributo_arbol | 7 / 0 | PK(id), BIT/default iguales; estructura vacía |
| stk_atributo_color_hex | 4 / 0 | PK(id), ambos UNIQUE y FK atributo con ON DELETE CASCADE. No se copia contador AUTO_INCREMENT=532; se preservan los IDs explícitos de la cohorte |
| stk_precio | 10 / 9 | PK(lista,item), índices item/moneda y FK respectivas. Se omite FK a stk_lista, fuera del perfil. Tabla vacía |
| stk_existencia | 6 / 0 | PK(item,deposito), índice depósito y ambas FK coinciden. Tabla vacía |
| stk_deposito | 6 / 2 | PK(id); corregido lote_existencia; color/visible omitidos. Tabla vacía |
| bas_moneda | 7 / 2 | PK(id); id_fe/color$ omitidos. Tabla vacía; icono no exportado |

Las FK físicas originales de nodo.arbol apuntan a **stk_atributo_arbol**, no a
stk_item. El catálogo actual busca nodos por item.id y padre; el perfil conserva
esa selección existente, no redefine las relaciones del ERP. Copiar esa FK exigiría
filas adicionales de árboles que no consume el catálogo, por eso se mantiene la
validación lógica y la estructura vacía, sin ampliar la copia a tablas externas.

Índices/FK del ERP completo omitidos no son dependencias de este perfil de lectura.
Los tipos se alinean con el origen; el esquema conserva sólo columnas requeridas por
las entidades/consultas del catálogo. La entidad productiva de depósito todavía
declara lote_existencia como varchar: no se cambió; aquí la tabla queda vacía y no
se ejercita ese campo. No habilitar operaciones de depósitos con este perfil mínimo.

## Codificación y colisiones

La fuente ficticia de integración ahora usa **latin1_swedish_ci**, no utf8mb4.
El recorrido probado ejecuta SELECT generados → HEX UTF8 → parser → SQL compilado
→ tablas utf8mb4_unicode_ci. Preservó literalmente `Árbol: áéíóú ñ Ñ ü Ü €`, NULL,
cadena vacía, BIT, grupos, familias, atributos, pesos, colores y URL aprobada.
También se verificó ida/vuelta de los 256 valores de byte latin1 mediante conversiones
del motor y HEX, sin warnings. Esto no detecta texto UTF8 que ya estuviera guardado
incorrectamente como latin1 en producción: requiere revisar la cohorte real.

Se probó que `ß` y `ss` no son iguales en latin1_swedish_ci pero sí en
utf8mb4_unicode_ci. Una carga ficticia con esas dos claves de familia devuelve
1062 y revierte, sin fusionar ni descartar filas. Se probaron además duplicados de
hex con distinto case y espacios finales, con rollback de **ambas bases** después
de haber insertado sus filas dentro de la transacción.

No se puede afirmar ausencia de colisiones en datos reales sin observarlos. Claves
únicas se protegen con restricciones; textos no únicos usados para filtros pueden
tener equivalencias nuevas y necesitan revisión de etiquetas/clases/nombres en la
cohorte. No introducir lowercase, correcciones de acentos ni normalizaciones de SKU.

## Consistencia de las consultas: procedimiento previo a la exportación

El generador actual **no abre una instantánea común del origen**. SET/PREPARE de
los guards no la crean; los conteos y la marca final sólo acreditan completitud de
transporte. Incluso con InnoDB, varios SELECT en autocommit pueden ver estados distintos.
La propuesta no cambia código/flags de producción para resolverlo.

Elegir y aprobar con DBA una de estas dos opciones, antes de la primera exportación:

1. **Ventana estable, opción de menor cambio para la cohorte inicial:** acordar una
   ventana breve sin ediciones/importaciones de metadatos de esos SKU/padres,
   familias, diccionarios/nodos y multihex, ni DDL sobre sus tablas. No bloquear
   checkout, pagos ni stock NG: no se exportan. DBA debe confirmar que no hay otro
   escritor de esos metadatos durante la ventana. Ejecutar cada exportador completo
   una vez, con cuenta SELECT y fail-fast, terminar la lectura y luego cerrar la
   ventana. Si hubo una edición, error, warning o desconexión, descartar ese paquete
   y repetir en otra ventana aprobada; no unir fragmentos de ejecuciones distintas.
2. **Snapshot breve del ERP**, si no se puede garantizar la ventana de datos:
   preparar un archivo envolvente con la siguiente secuencia, ejecutar en **una
   sola conexión mysql batch** y sin volver al prompt ni reconectar entre partes:

   ```sql
   SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ;
   START TRANSACTION WITH CONSISTENT SNAPSHOT;
   -- Contenido INTEGRO de export-erp.sql aprobado, incluidos guards y cierre.
   COMMIT;
   ```

   Es sintaxis disponible en 5.5; no añadir START TRANSACTION READ ONLY de versiones
   posteriores. No usar FOR UPDATE, LOCK IN SHARE MODE o LOCK TABLES. La cuenta
   SELECT limita permisos; la transacción no concede por sí misma sólo lectura.
   Acordar duración breve, revisar plan/índices y evitar cambios DDL igualmente.
   Si falla, cerrar conexión y descartar salida; nunca force/reconnect. No mantener
   la transacción mientras una persona revisa archivos. Esta envoltura se documentó
   como alternativa: no se implementó ni probó contra MySQL 5.5 real en este turno.

El back opcional está en otro servidor: dos snapshots separados no forman uno
global. Si se necesitan puentes, coordinar estabilidad también allí; para la primera
cohorte puede mantenerse colorAttributeIds vacío y no consultar back productivo.
No ejecutar ninguna de las opciones hasta recibir autorización de exportación.

## Pruebas y límites

Comando ejecutado desde PowerShell, con los binarios locales previamente preparados:

```powershell
$env:WG_TEST_MYSQL_HOME = Join-Path $env:TEMP 'wetech-wg-catalogo-8046\engine\mysql-8.0.46-winx64'
$env:WG_TEST_MYSQL_OLD_HOME = 'C:\Program Files\MySQL\MySQL Server 8.0'
node --test scripts/wg-catalogo-datos/mysql.integration.test.cjs scripts/wg-catalogo-datos/pack.test.cjs scripts/wg-catalogo-prueba/safety.test.cjs
```

Resultado final: **97/97**, 0 omitidas, aproximadamente 44 segundos. Distribución:
47 offline de pack, 8 seguridad y 42 de integración (incluido el agrupador de
node:test). Son veinte pruebas adicionales respecto de las 77 iniciales.

Nuevas regresiones: los dos duplicados, orden 00/-0, case/PAD SPACE, combinaciones
válidas bajo otro atributo, pérdida de UNIQUE, índice no único/prefijo parcial,
pérdida de PK item, detección posterior de duplicados, conversión completa latin1,
colisión entre collations y rollback. Se mantuvieron las anteriores de seguridad,
integridad, errores de carga, versión, identidad y permisos SELECT.

No se probó el motor 5.5.62 en ejecución: el dump se comparó offline y el origen
ficticio latin1 corrió en MySQL 8.0.46 portable Windows. Sigue pendiente la validación
operativa con la cuenta/canal autorizados, sin asumir que el host del encabezado
del dump es un destino nuevo permitido. No se cambió ninguna dirección de conexión.

**Conclusión:** los scripts corregidos están técnicamente preparados para solicitar
autorización de una exportación comercial limitada. Antes de ejecutarla faltan
aprobar IDs/clases/URL exactos, identidad/TLS/permisos y ventana estable o estrategia
de snapshot. No se declara aprobado el catálogo WG real ni se habilitan compras.
