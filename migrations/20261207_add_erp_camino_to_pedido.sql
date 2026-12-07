-- Ejecutar en BACK_DB_NAME. Los pedidos existentes reciben NG.
ALTER TABLE `pedido`
  ADD COLUMN `erp_camino` ENUM('NG', 'WG') NOT NULL DEFAULT 'NG',
  ADD KEY `idx_pedido_erp_camino_estado` (`erp_camino`, `estado`);
