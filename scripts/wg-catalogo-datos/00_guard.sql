-- Probado en MySQL 8.0.46 descartable. Cliente batch SIN --force/SOURCE/reconnect.
-- El operador debe fijar ambas variables mediante --init-command, sin passwords.
SET @wg_catalogo_destino_ok = COALESCE(
  DATABASE() = 'mdz3dstore_test'
  AND DATABASE() NOT IN ('mdz3dstore','we_tech_back')
  AND @wg_catalogo_expected_uuid REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  AND LOWER(@@server_uuid) = LOWER(@wg_catalogo_expected_uuid)
  AND @@hostname = @wg_catalogo_expected_hostname
  AND SUBSTRING_INDEX(VERSION(),'-',1) = '8.0.46'
  AND (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('mdz3dstore','we_tech_back')) = 0
  AND (SELECT COUNT(*) FROM information_schema.SCHEMATA
       WHERE SCHEMA_NAME IN ('mdz3dstore_test','we_tech_back_test')) = 2
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test')) = 12
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='mdz3dstore_test' AND TABLE_TYPE='BASE TABLE' AND ENGINE='InnoDB'
       AND TABLE_NAME IN ('stk_familia','bas_moneda','stk_deposito','stk_item','stk_precio','stk_existencia','stk_atributo','stk_atributo_arbol','stk_atributo_nodo','stk_atributo_color_hex')) = 10
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='we_tech_back_test' AND TABLE_TYPE='BASE TABLE' AND ENGINE='InnoDB' AND TABLE_NAME IN ('colors','color_groups')) = 2
  AND EXISTS (SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA='mdz3dstore_test' AND TABLE_NAME='stk_item' AND INDEX_NAME='PRIMARY'
    GROUP BY INDEX_NAME HAVING COUNT(*)=1 AND MAX(COLUMN_NAME)='id' AND MAX(NON_UNIQUE)=0 AND COUNT(SUB_PART)=0)
  AND EXISTS (SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA='mdz3dstore_test' AND TABLE_NAME='stk_atributo_color_hex' AND NON_UNIQUE=0
    GROUP BY INDEX_NAME HAVING COUNT(*)=2 AND COUNT(SUB_PART)=0
      AND GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ',')='atributo_id,orden')
  AND EXISTS (SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA='mdz3dstore_test' AND TABLE_NAME='stk_atributo_color_hex' AND NON_UNIQUE=0
    GROUP BY INDEX_NAME HAVING COUNT(*)=2 AND COUNT(SUB_PART)=0
      AND GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ',')='atributo_id,hex')
  AND (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA IN ('mdz3dstore_test','we_tech_back_test')) = 0
  AND (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test')) = 0
  AND (SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA IN ('mdz3dstore_test','we_tech_back_test')) = 0
  AND (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test') AND REFERENCED_TABLE_SCHEMA <> TABLE_SCHEMA) = 0, 0);
SET @wg_catalogo_guard_sql = IF(@wg_catalogo_destino_ok,
  'SELECT 1 AS destino_prueba_verificado',
  'SELECT * FROM information_schema.WG_ABORT_DESTINO_NO_AUTORIZADO');
PREPARE wg_catalogo_guard FROM @wg_catalogo_guard_sql;
EXECUTE wg_catalogo_guard;
DEALLOCATE PREPARE wg_catalogo_guard;
-- Si no coincide, PREPARE falla (tabla de sistema inexistente) ANTES de DDL/DML.
-- El cliente debe parar al primer error. Nunca usar --force ni SOURCE interactivo.
