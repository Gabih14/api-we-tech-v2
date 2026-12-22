-- PASO 02 — POSTCHECK. Solo lectura. Comparar con evidencia/00-preflight.txt.

-- Esquema esperado.
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pedido'
   AND COLUMN_NAME IN ('total', 'total_wg_centavos') ORDER BY COLUMN_NAME;
-- [total decimal(10,2) YES] [total_wg_centavos decimal(32,0) YES]  <- total SIGUE DECIMAL(10,2)

SELECT TABLE_NAME, CONSTRAINT_NAME, CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS
 WHERE TABLE_SCHEMA = DATABASE()
   AND TABLE_NAME IN ('pedido', 'checkout_wg_intento', 'checkout_wg_reserva_lab')
 ORDER BY TABLE_NAME, CONSTRAINT_NAME;
-- Esperado, ademas de los previos de pedido:
--  checkout_wg_intento: PRIMARY, uq_checkout_wg_clave, uq_checkout_wg_external, uq_checkout_wg_pedido,
--    fk_checkout_wg_pedido, ck_checkout_wg_estado, ck_checkout_wg_importe, ck_checkout_wg_test
--  checkout_wg_reserva_lab: PRIMARY, uq_reserva_lab_intento, uq_reserva_lab_external,
--    fk_reserva_lab_intento, ck_reserva_lab_autorizacion, ck_reserva_lab_test
--  pedido: ck_pedido_importe_por_camino

SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
   AND TABLE_NAME IN ('checkout_wg_intento', 'checkout_wg_reserva_lab');      -- [InnoDB x2]
SELECT COUNT(*) AS intentos FROM checkout_wg_intento;                         -- [0]
SELECT COUNT(*) AS cupos FROM checkout_wg_reserva_lab;                        -- [0]

-- Datos NG intactos: debe coincidir EXACTAMENTE con 00-preflight.
SELECT COUNT(*) AS pedidos, SUM(erp_camino = 'WG') AS pedidos_wg, SUM(total IS NULL) AS total_nulo,
       SUM(total) AS suma_total, MAX(id) AS max_id,
       BIT_XOR(CRC32(CONCAT_WS('|', id, external_id, total, estado, erp_camino, metodo_pago,
                               cliente_cuit, IFNULL(comprobante_numero, '')))) AS huella_ng
  FROM pedido;
SELECT COUNT(*) AS items, BIT_XOR(CRC32(CONCAT_WS('|', id, pedidoId, cantidad, subtotal))) AS huella_items
  FROM pedido_item;

-- Pruebas negativas de las restricciones, sin dejar rastro (ROLLBACK).
-- Cada INSERT debe FALLAR con ER_CHECK_CONSTRAINT_VIOLATED (3819). Ejecutar a mano,
-- una por una, en una sesion separada (no READ ONLY):
--   START TRANSACTION;
--   INSERT INTO pedido (cliente_cuit, cliente_nombre, external_id, total, total_wg_centavos, erp_camino)
--     VALUES ('0', 'x', 'ck-ng', NULL, NULL, 'NG');                -- NG sin total -> 3819
--   INSERT INTO pedido (cliente_cuit, cliente_nombre, external_id, total, total_wg_centavos, erp_camino)
--     VALUES ('0', 'x', 'ck-wg', 10.00, 1000, 'WG');               -- WG con total legado -> 3819
--   ROLLBACK;
