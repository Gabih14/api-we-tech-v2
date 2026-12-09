-- SOLO LECTURA. Seleccionar BACK_DB_NAME desde el cliente, usando cuenta de auditoría.
-- No ejecutar contra una base elegida por omisión sin verificar su identidad.
SELECT DATABASE() AS base_seleccionada, VERSION() AS version_mysql;

SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('pedido', 'pedido_item', 'erp_outbox');

-- Comparar todas las columnas de outbox, nulabilidad, defaults y tipos con la migración.
-- pedido.total debe conservar centavos; no inferir su tipo desde la entidad TypeScript.
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT,
       EXTRA, CHARACTER_SET_NAME, COLLATION_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (TABLE_NAME = 'erp_outbox' OR
       (TABLE_NAME = 'pedido' AND COLUMN_NAME IN ('erp_camino', 'external_id', 'total')))
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, SUB_PART
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('pedido', 'erp_outbox')
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;

-- Ejecutar las siguientes consultas por separado, sólo si tabla/columna existen.
-- No se muestran IDs, referencias de pagos, payloads ni datos de clientes.
SELECT erp_camino, estado, COUNT(*) AS cantidad FROM pedido GROUP BY erp_camino, estado;
SELECT erp_camino, tipo, estado, accion, COUNT(*) AS cantidad
FROM erp_outbox GROUP BY erp_camino, tipo, estado, accion;
SELECT COUNT(*) AS leases_vigentes FROM erp_outbox
WHERE estado = 'PROCESANDO' AND vence_lease > NOW();
