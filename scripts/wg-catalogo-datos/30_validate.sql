-- SOLO LECTURA, probado en motor descartable. Identidad esperada por --init-command.
SET @wg_catalogo_destino_ok = COALESCE(DATABASE()='mdz3dstore_test'
  AND LOWER(@@server_uuid)=LOWER(@wg_catalogo_expected_uuid)
  AND @@hostname=@wg_catalogo_expected_hostname
  AND SUBSTRING_INDEX(VERSION(),'-',1)='8.0.46'
  AND (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('mdz3dstore','we_tech_back'))=0
  AND @wg_catalogo_expected_uuid REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',0);
SET @wg_catalogo_guard_sql=IF(@wg_catalogo_destino_ok,'SELECT 1 AS destino_prueba_verificado',
  'SELECT * FROM information_schema.WG_ABORT_DESTINO_NO_AUTORIZADO');
PREPARE wg_catalogo_guard FROM @wg_catalogo_guard_sql;
EXECUTE wg_catalogo_guard;
DEALLOCATE PREPARE wg_catalogo_guard;

SELECT TABLE_SCHEMA,TABLE_NAME,TABLE_TYPE,ENGINE,TABLE_COLLATION
FROM information_schema.TABLES
WHERE TABLE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test') ORDER BY TABLE_SCHEMA,TABLE_NAME;

SELECT 'familias' AS conjunto,COUNT(*) AS filas FROM mdz3dstore_test.stk_familia
UNION ALL SELECT 'items',COUNT(*) FROM mdz3dstore_test.stk_item
UNION ALL SELECT 'atributos',COUNT(*) FROM mdz3dstore_test.stk_atributo
UNION ALL SELECT 'nodos',COUNT(*) FROM mdz3dstore_test.stk_atributo_nodo
UNION ALL SELECT 'hex',COUNT(*) FROM mdz3dstore_test.stk_atributo_color_hex
UNION ALL SELECT 'colors',COUNT(*) FROM we_tech_back_test.colors
UNION ALL SELECT 'color_groups',COUNT(*) FROM we_tech_back_test.color_groups;

-- Todos estos conteos deben ser cero. No es suficiente que las tablas existan.
SELECT 'padres_huerfanos' AS control,COUNT(*) AS errores FROM mdz3dstore_test.stk_item i
LEFT JOIN mdz3dstore_test.stk_item p ON p.id=i.id_padre WHERE i.id_padre IS NOT NULL AND p.id IS NULL
UNION ALL SELECT 'familias_huerfanas',COUNT(*) FROM mdz3dstore_test.stk_item i
LEFT JOIN mdz3dstore_test.stk_familia f ON f.id=i.familia WHERE i.familia IS NOT NULL AND f.id IS NULL
UNION ALL SELECT 'arbol_sin_item',COUNT(*) FROM mdz3dstore_test.stk_atributo_nodo n
LEFT JOIN mdz3dstore_test.stk_item i ON i.id=n.arbol WHERE i.id IS NULL
UNION ALL SELECT 'atributo_huerfano',COUNT(*) FROM mdz3dstore_test.stk_atributo_nodo n
LEFT JOIN mdz3dstore_test.stk_atributo a ON a.id=n.atributo WHERE a.id IS NULL
UNION ALL SELECT 'atributo_padre_huerfano',COUNT(*) FROM mdz3dstore_test.stk_atributo_nodo n
LEFT JOIN mdz3dstore_test.stk_atributo a ON a.id=n.atributo_padre WHERE n.atributo_padre IS NOT NULL AND a.id IS NULL
UNION ALL SELECT 'puente_color_huerfano',COUNT(*) FROM we_tech_back_test.colors c
LEFT JOIN mdz3dstore_test.stk_atributo a ON a.id=c.stk_atributo_id WHERE a.id IS NULL OR a.clase<>'Colores'
UNION ALL SELECT 'grupo_color_huerfano',COUNT(*) FROM we_tech_back_test.colors c
LEFT JOIN we_tech_back_test.color_groups g ON g.id=c.color_group_id WHERE c.color_group_id IS NOT NULL AND g.id IS NULL
UNION ALL SELECT 'notas_no_minimizadas',COUNT(*) FROM mdz3dstore_test.stk_item WHERE notas IS NOT NULL OR presentacion IS NOT NULL
UNION ALL SELECT 'precios_ng_no_vacios',COUNT(*) FROM mdz3dstore_test.stk_precio
UNION ALL SELECT 'stock_ng_no_vacio',COUNT(*) FROM mdz3dstore_test.stk_existencia;

-- Cero grupos duplicados bajo la collation REAL del destino, incluso si alguien
-- retiro un indice despues de la carga. No sustituye al guard previo de indices.
SELECT 'hex_orden_duplicado' AS control,COUNT(*) AS errores
FROM (SELECT atributo_id,orden FROM mdz3dstore_test.stk_atributo_color_hex
  GROUP BY atributo_id,orden HAVING COUNT(*)>1) d
UNION ALL SELECT 'hex_valor_duplicado',COUNT(*)
FROM (SELECT atributo_id,hex FROM mdz3dstore_test.stk_atributo_color_hex
  GROUP BY atributo_id,hex HAVING COUNT(*)>1) d;

SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME,SUB_PART
FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='mdz3dstore_test'
  AND ((TABLE_NAME='stk_item' AND INDEX_NAME='PRIMARY') OR TABLE_NAME='stk_atributo_color_hex')
ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX;

-- Se permite publicar SKU/atributos comerciales revisados, nunca datos personales.
SELECT id,id_padre,familia,CAST(visible AS UNSIGNED) AS visible,is_padre,
  OCTET_LENGTH(foto) AS bytes_foto,
  CASE WHEN foto IS NULL THEN 'SIN_IMAGEN_APROBADA'
       WHEN CONVERT(foto USING utf8mb4) LIKE 'https://%' AND LOCATE('?',CONVERT(foto USING utf8mb4))=0
         THEN 'URL_HTTPS_REVISAR_CON_POLITICA' ELSE 'IMAGEN_NO_CONFORME' END AS imagen
FROM mdz3dstore_test.stk_item ORDER BY id;

SELECT n.arbol,n.camino,a.id,a.clase,a.nombre,a.color,a.grupo_atributo,a.subgrupo_atributo
FROM mdz3dstore_test.stk_atributo_nodo n
JOIN mdz3dstore_test.stk_atributo a ON a.id=n.atributo
WHERE a.clase IN ('Peso Neto','Colores','Marca','Material','Línea','Origen','Grupo Web')
ORDER BY n.arbol,a.clase,n.camino;

-- Diagnostico: filamentos sin peso/color propio o heredado. Revisar excepciones.
SELECT i.id FROM mdz3dstore_test.stk_item i
WHERE COALESCE(i.is_padre,0)=0 AND i.grupo IN ('FILAMENTO 3D','FILAMENTOS')
  AND (NOT EXISTS(SELECT 1 FROM mdz3dstore_test.stk_atributo_nodo n JOIN mdz3dstore_test.stk_atributo a ON a.id=n.atributo
    WHERE (n.arbol=i.id OR n.arbol=i.id_padre) AND a.clase='Peso Neto')
  OR NOT EXISTS(SELECT 1 FROM mdz3dstore_test.stk_atributo_nodo n JOIN mdz3dstore_test.stk_atributo a ON a.id=n.atributo
    WHERE (n.arbol=i.id OR n.arbol=i.id_padre) AND a.clase='Colores'));

SELECT REFERENCED_TABLE_SCHEMA,TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test') AND REFERENCED_TABLE_SCHEMA<>TABLE_SCHEMA;
SELECT TRIGGER_SCHEMA,TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA IN ('mdz3dstore_test','we_tech_back_test');
SELECT ROUTINE_SCHEMA,ROUTINE_NAME FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test');
SELECT EVENT_SCHEMA,EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA IN ('mdz3dstore_test','we_tech_back_test');
