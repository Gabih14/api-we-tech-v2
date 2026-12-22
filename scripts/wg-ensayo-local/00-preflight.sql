-- PASO 00 — PREFLIGHT. Solo lectura (correr con --init-command="SET SESSION TRANSACTION READ ONLY").
-- Guardar la salida completa en evidencia/00-preflight.txt; 02-postcheck.sql la compara.
-- Valores esperados relevados el 2026-12-22 entre corchetes.

SELECT @@hostname AS host,               -- [WETECH-TER-ADMIN]
       @@port AS puerto,                 -- [3309]
       @@server_uuid AS uuid,            -- [72f151a5-fe38-11f1-832f-1c697a4eef59]
       VERSION() AS version,             -- [8.0.46]
       DATABASE() AS base,               -- [we_tech_back_pruebas_191]
       @@read_only AS read_only,         -- [0]
       @@foreign_key_checks AS fk,       -- [1]
       @@sql_mode AS sql_mode;           -- [... STRICT_TRANS_TABLES ...]

-- Independencia: todo vacio o 0.
SELECT COUNT(*) AS servidores_federados FROM mysql.servers;                                   -- [0]
SELECT COUNT(*) AS eventos FROM information_schema.EVENTS;                                    -- [0]
SELECT COUNT(*) AS triggers FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE(); -- [0]
SELECT COUNT(*) AS no_innodb FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = DATABASE() AND ENGINE <> 'InnoDB';                                       -- [0]
SELECT COUNT(*) AS hilos_replica FROM information_schema.PROCESSLIST
 WHERE COMMAND LIKE 'Binlog Dump%';                                                            -- [0]

-- Esquema previo.
SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pedido' AND COLUMN_NAME = 'total';         -- [decimal(10,2) NO NULL]
SELECT COUNT(*) AS tablas_v4 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
 AND TABLE_NAME IN ('checkout_wg_intento', 'checkout_wg_reserva_lab');                         -- [0]
SELECT COUNT(*) AS col_total_wg FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
 AND TABLE_NAME = 'pedido' AND COLUMN_NAME = 'total_wg_centavos';                              -- [0]

-- Huella de los datos NG (no muestra datos personales; debe ser IDENTICA en 02).
SELECT COUNT(*) AS pedidos,                                    -- [2331]
       SUM(erp_camino = 'WG') AS pedidos_wg,                   -- [0]
       SUM(total IS NULL) AS total_nulo,                       -- [0]
       SUM(total) AS suma_total,
       MAX(id) AS max_id,                                      -- [2345]
       BIT_XOR(CRC32(CONCAT_WS('|', id, external_id, total, estado, erp_camino, metodo_pago,
                               cliente_cuit, IFNULL(comprobante_numero, '')))) AS huella_ng
  FROM pedido;
SELECT COUNT(*) AS items, BIT_XOR(CRC32(CONCAT_WS('|', id, pedidoId, cantidad, subtotal))) AS huella_items
  FROM pedido_item;
