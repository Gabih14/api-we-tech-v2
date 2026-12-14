-- SOLO SELECT/SHOW de metadatos. Preparado; NO ejecutado contra el origen real.
-- Primero verificar manualmente identidad, version y TLS. No contiene credenciales.
-- ERP: 10 tablas; back: 2 tablas, en otra conexion opcional. No consulta filas de negocio.

SELECT DATABASE() AS esquema_actual,
  CASE WHEN DATABASE() IN ('mdz3dstore','we_tech_back') THEN 'REVISAR_IDENTIDAD_PREVIA'
       ELSE 'DETENER_ESQUEMA_INCORRECTO' END AS control;

-- No visible puede significar permisos insuficientes, no ausencia. Confirmar con DBA.
SELECT e.esquema,e.tabla,t.TABLE_TYPE,t.ENGINE,t.TABLE_COLLATION,
  CASE WHEN t.TABLE_NAME IS NULL THEN 'NO_VISIBLE_REVISAR_DBA'
       WHEN t.TABLE_TYPE<>'BASE TABLE' THEN 'DETENER_NO_ES_TABLA_BASE'
       ELSE 'TABLA_BASE' END AS control
FROM (
  SELECT 'mdz3dstore' AS esquema,'stk_item' AS tabla
  UNION ALL SELECT 'mdz3dstore','stk_familia'
  UNION ALL SELECT 'mdz3dstore','stk_precio'
  UNION ALL SELECT 'mdz3dstore','bas_moneda'
  UNION ALL SELECT 'mdz3dstore','stk_existencia'
  UNION ALL SELECT 'mdz3dstore','stk_deposito'
  UNION ALL SELECT 'mdz3dstore','stk_atributo'
  UNION ALL SELECT 'mdz3dstore','stk_atributo_nodo'
  UNION ALL SELECT 'mdz3dstore','stk_atributo_arbol'
  UNION ALL SELECT 'mdz3dstore','stk_atributo_color_hex'
  UNION ALL SELECT 'we_tech_back','colors'
  UNION ALL SELECT 'we_tech_back','color_groups'
) e LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA=e.esquema AND t.TABLE_NAME=e.tabla
WHERE e.esquema=DATABASE() ORDER BY e.tabla;

SELECT c.TABLE_NAME,c.ORDINAL_POSITION,c.COLUMN_NAME,c.COLUMN_TYPE,c.IS_NULLABLE,
  c.COLUMN_DEFAULT,c.CHARACTER_MAXIMUM_LENGTH,c.CHARACTER_OCTET_LENGTH,
  c.NUMERIC_PRECISION,c.NUMERIC_SCALE,c.CHARACTER_SET_NAME,c.COLLATION_NAME,c.EXTRA
FROM information_schema.COLUMNS c
WHERE c.TABLE_SCHEMA=DATABASE() AND ((DATABASE()='mdz3dstore' AND c.TABLE_NAME IN ('stk_item','stk_familia','stk_precio','bas_moneda','stk_existencia','stk_deposito','stk_atributo','stk_atributo_nodo','stk_atributo_arbol','stk_atributo_color_hex')) OR (DATABASE()='we_tech_back' AND c.TABLE_NAME IN ('colors','color_groups')))
ORDER BY c.TABLE_NAME,c.ORDINAL_POSITION;

SELECT s.TABLE_NAME,s.INDEX_NAME,s.NON_UNIQUE,s.SEQ_IN_INDEX,s.COLUMN_NAME,
  s.SUB_PART,s.COLLATION,s.INDEX_TYPE
FROM information_schema.STATISTICS s
WHERE s.TABLE_SCHEMA=DATABASE() AND ((DATABASE()='mdz3dstore' AND s.TABLE_NAME IN ('stk_item','stk_familia','stk_precio','bas_moneda','stk_existencia','stk_deposito','stk_atributo','stk_atributo_nodo','stk_atributo_arbol','stk_atributo_color_hex')) OR (DATABASE()='we_tech_back' AND s.TABLE_NAME IN ('colors','color_groups')))
ORDER BY s.TABLE_NAME,s.INDEX_NAME,s.SEQ_IN_INDEX;

SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION,k.COLUMN_NAME,
  k.REFERENCED_TABLE_SCHEMA,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,
  r.UPDATE_RULE,r.DELETE_RULE
FROM information_schema.KEY_COLUMN_USAGE k
LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS r
  ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME
  AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
WHERE k.TABLE_SCHEMA=DATABASE() AND ((DATABASE()='mdz3dstore' AND k.TABLE_NAME IN ('stk_item','stk_familia','stk_precio','bas_moneda','stk_existencia','stk_deposito','stk_atributo','stk_atributo_nodo','stk_atributo_arbol','stk_atributo_color_hex')) OR (DATABASE()='we_tech_back' AND k.TABLE_NAME IN ('colors','color_groups')))
ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION;

-- Sin cuerpos de triggers. Salida vacia no acredita ausencia sin visibilidad DBA.
SELECT TRIGGER_NAME,EVENT_OBJECT_TABLE,ACTION_TIMING,EVENT_MANIPULATION
FROM information_schema.TRIGGERS t
WHERE t.TRIGGER_SCHEMA=DATABASE() AND
  ((DATABASE()='mdz3dstore' AND EVENT_OBJECT_TABLE IN ('stk_item','stk_familia','stk_precio','bas_moneda','stk_existencia','stk_deposito','stk_atributo','stk_atributo_nodo','stk_atributo_arbol','stk_atributo_color_hex')) OR
   (DATABASE()='we_tech_back' AND EVENT_OBJECT_TABLE IN ('colors','color_groups')))
ORDER BY EVENT_OBJECT_TABLE,TRIGGER_NAME;

-- Constantes, no datos reales: comprobar soporte de conversion del motor/cliente.
SELECT HEX(CONVERT(_latin1 0xF1 USING utf8mb4)) AS enye_esperada_C3B1,
       HEX(CAST(CAST(b'1' AS UNSIGNED) AS CHAR)) AS bit_uno_esperado_31;
SHOW WARNINGS;
