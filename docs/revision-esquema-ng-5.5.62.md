# Comparación con la inspección NG 5.5.62

**Revisión inicial histórica.** Las propuestas y pendientes de este texto fueron
resueltos o actualizados en [la revalidación de 97 pruebas](revalidacion-unique-catalogo-wg.md),
que ya compara el archivo de estructura real suministrado por Gabriel.

11/12/2026. Revisión local de archivos y de resultados informados por Gabriel.
No se accedió a producción, no se ejecutaron exportaciones, no se modificaron bases
ni scripts ejecutables. Las correcciones siguientes son propuestas, no aplicadas.

## Hallazgos comprobados

| Aspecto | Resultado |
|---|---|
| Motor | Las diez tablas origen son InnoDB según Gabriel; las diez ERP de 10_schema.sql también son InnoDB |
| Collation | Diferencia intencional: origen latin1_swedish_ci, destino utf8mb4_unicode_ci; no son equivalentes |
| Nodo | PRIMARY KEY (arbol,camino) coincide |
| Precio | PRIMARY KEY (lista,item) coincide; sólo estructura, sin exportar filas |
| Existencia | PRIMARY KEY (item,deposito) coincide; sólo estructura, sin exportar filas |
| Flags | visible BIT(1) en item y árbol coincide; el exportador convierte el BIT de item a texto 0/1 antes de HEX; árbol no lleva datos |
| Multihex | PK (id) coincide, pero FALTAN UNIQUE (atributo_id,orden) y UNIQUE (atributo_id,hex) en el destino |
| Orden del item | Faltan columna orden e índice (orden,id) en el perfil mínimo; la entidad item no declara orden y getCatalogo no lo consulta |
| BLOB | foto/icono sólo están como columnas de estructura; el exportador no las selecciona |
| Otros tipos/longitudes | El resumen recibido no contiene COLUMN_TYPE, longitudes, nulabilidad ni signedness de todas las columnas: coincidencia con el origen NO confirmada |

Evidencia: [10_schema.sql](../scripts/wg-catalogo-datos/10_schema.sql), líneas 38–43,
53, 62, 76, 83 y 86–90; [pack.cjs](../scripts/wg-catalogo-datos/pack.cjs), líneas
6–14, 70–91, 154–196 y 231; [getCatalogo](../src/stk-item/stk-item.service.ts),
líneas 515–555. El catálogo ordena productos por nombre; los órdenes de atributos
provienen de stk_atributo.orden, que sí se exporta.

El índice origen (orden,id) NO sustituye a uno cuyo primer campo sea id para las
búsquedas WHERE id IN (...). Confirmar PK/UNIQUE/índice por id en el resultado de
metadatos de stk_item; no se deduce del índice compuesto informado. El destino sí
tiene PRIMARY KEY(id). No modificar índices productivos para resolverlo aquí.

## Corrección necesaria: unicidad multihex

En la definición futura de stk_atributo_color_hex, antes de crear las bases test,
añadir estas restricciones al DDL propuesto (no es una instrucción de ejecución):

```sql
UNIQUE KEY uq_cat_hex_orden (atributo_id, orden),
UNIQUE KEY uq_cat_hex_valor (atributo_id, hex),
```

pack valida hoy PK(id), tipos y referencias, pero no las dos combinaciones UNIQUE.
Se recomienda rechazarlas también offline antes de generar la carga; comparar orden
como entero exacto, sin conversiones monetarias ni redondeos. Para equivalencias de
texto por collation, la autoridad final debe ser el UNIQUE de MySQL, no una supuesta
implementación de utf8mb4_unicode_ci con lowercase de JavaScript.

Agregar regresiones: distinto id con mismo atributo/orden, distinto id con mismo
atributo/hex, multicolor válido con órdenes/hex distintos, y mismo orden/hex bajo
otro atributo permitido. Verificar índices mediante information_schema.STATISTICS
y rollback completo ante duplicados. Los 77 tests anteriores no cubrían estas
restricciones del origen recién informadas: no acreditan la versión corregida.

El orden del item no es bloqueante para este catálogo mínimo. Mantener su omisión
documentada; si se decide replicarlo, primero confirmar tipo, NULL y default reales.
No inventar una columna INT a partir únicamente del nombre del índice.

## Textos, HEX y MySQL 5.5

La secuencia existente es correcta para columnas con charset correctamente declarado:
CONVERT(columna USING utf8mb4) → HEX → decodificación UTF8 estricta en Node →
CONVERT(UNHEX(...) USING utf8mb4) en destino. No se copian bytes latin1 como si fueran
UTF8. Ejemplos de caracteres: á E1→C3A1, é E9→C3A9, ñ F1→C3B1, ü FC→C3BC.
El HEX de transporte de un color textual #FF0000 se decodifica de vuelta a ese
texto; no se interpreta como importe, número ni contenido binario de imagen.

NULL se representa con ~, distinto de cadena vacía. Un BIT 1 produce texto 1,
HEX 31. Los nombres de columna deben conservar su charset declarado; la collation
por defecto de una tabla no demuestra que todas sus columnas usen latin1.

Riesgos pendientes: texto UTF8 guardado erróneamente como latin1 puede convertirse
sin warnings y seguir mal; collation nueva puede unir valores que antes eran distintos;
deben revisarse acentos, mayúsculas, espacios y colisiones sobre la cohorte autorizada.
No reparar texto, normalizar SKU ni eliminar duplicados automáticamente.

El generador utiliza SET/PREPARE de sesión, SELECT, UNION, CAST, CONVERT, HEX y
SHOW WARNINGS; no introduce CTE, JSON ni sintaxis de MySQL 8 en el origen. MySQL
5.5.62 soporta utf8mb4. Compatibilidad revisada estáticamente; las consultas generadas
no se ejecutaron en un 5.5 real. El DDL MySQL 8 es sólo para destino test.
Persisten la comprobación de cliente/TLS/identidad y la revisión de columnas e índices.

Todas las tablas son InnoDB: ya no corresponde el riesgo específico de bloqueos
de lectura MyISAM en estas diez tablas. Sí puede haber espera por metadatos/carga
del servidor. El exportador no abre una transacción consistente de origen: cada
SELECT/count puede observar otro estado. Acordar ventana estable o preparar y probar
una transacción breve REPEATABLE READ / WITH CONSISTENT SNAPSHOT compatible con 5.5,
sin añadir READ ONLY de versiones posteriores. No se implementó ese cambio.

## Qué se exportaría y qué queda excluido

ERP: familia, item, atributo, nodo y multihex opcional, sólo cohortes y columnas
aprobadas. Back opcional: puentes/grupos. pack.MODEL no incluye foto, icono,
stk_precio ni stk_existencia. Las menciones a precios/existencias en compile son
comprobaciones de tablas VACÍAS de destino, no consultas de exportación al origen.
No se exportan notas, presentación, clientes, pedidos, pagos, sesiones ni outbox.

La política images puede incorporar una URL pública aprobada al campo foto de test:
eso no copia el BLOB productivo. Sin imágenes aprobadas, foto queda NULL. Ninguna
cuenta ni autorización se habilitó durante esta revisión.

## Cohorte propuesta: nueve SKU y un décimo opcional

| Plazas | Cobertura | Identificadores |
|---|---|---|
| 1–2 | Dos variantes del mismo padre, colores diferentes | Pendientes |
| 3 | Otro material y marca/línea/origen | Pendiente |
| 4 | Otro peso neto | Pendiente |
| 5 | Multicolor, varios hex/órdenes; franja si existe | Pendiente |
| 6 | Vendible sin padre | Pendiente |
| 7 | Otra familia/categoría | Pendiente |
| 8 | Visible con disponibleWeb cero, confirmado por WG PRUEBA | Pendiente |
| 9 | No visible | Pendiente |
| 10 opcional | Discontinuado, confirmado por WG PRUEBA | Pendiente |

Tomar IDs exactos de un listado comercial autorizado; no se recibieron IDs para
completar esas plazas. No inferir disponibleWeb ni discontinuado desde NG. Añadir
padres al cierre sin contarlos como variantes vendibles. Incluir clases necesarias
para identidad, filtros, peso y colores; no limitar a Marca/Material omitiendo Línea
u Origen presentes. Mantener la política bloqueada hasta la aprobación de contenido.

## Conclusión

**Preparación todavía condicionada para solicitar ejecución de exportación real.**
Resolver UNIQUE multihex y revalidarlos localmente; completar metadatos de columnas
y acceso indexado por id; aprobar IDs/clases/URLs exactos, identidad/TLS/cuenta y
ventana de lectura o estrategia de snapshot. Las diferencias de orden no bloquean
el perfil mínimo. No hay aprobación implícita de exportación ni acceso a producción.
