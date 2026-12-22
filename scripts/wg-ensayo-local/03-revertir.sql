-- PASO 03 — REVERTIR el esquema de 01. NO EJECUTADO.
-- Solo si 01 fallo o se decide abandonar ANTES de cualquier ensayo: aborta si hay
-- intentos, cupos o pedidos WG. Con evidencia, NO revertir: conservar la base
-- y, si hace falta volver atras, restaurar el respaldo en OTRA base (doc §2.5).
-- Tolera una aplicacion parcial: cada paso verifica que su objeto exista.

SET @revertir_ok = COALESCE(
      DATABASE() = 'we_tech_back_pruebas_191'
  AND @@server_uuid = '72f151a5-fe38-11f1-832f-1c697a4eef59'
  AND @@hostname = 'WETECH-TER-ADMIN'
  AND @@port = 3309
  AND NOT EXISTS (SELECT 1 FROM pedido WHERE erp_camino = 'WG' OR total IS NULL),
  0);
SET @g = IF(@revertir_ok, 'SELECT 1 AS revertir_verificado',
  'SELECT * FROM information_schema.ABORTAR_REVERSION_NO_PERMITIDA');
PREPARE g FROM @g; EXECUTE g; DEALLOCATE PREPARE g;

-- Abortar si hay filas en tablas nuevas (evidencia).
SET @hay_lab = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'checkout_wg_reserva_lab');
SET @q = IF(@hay_lab = 0, 'SELECT 0 INTO @cupos', 'SELECT COUNT(*) INTO @cupos FROM checkout_wg_reserva_lab');
PREPARE q FROM @q; EXECUTE q; DEALLOCATE PREPARE q;
SET @hay_int = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'checkout_wg_intento');
SET @q = IF(@hay_int = 0, 'SELECT 0 INTO @intentos', 'SELECT COUNT(*) INTO @intentos FROM checkout_wg_intento');
PREPARE q FROM @q; EXECUTE q; DEALLOCATE PREPARE q;
SET @g = IF(@cupos = 0 AND @intentos = 0, 'SELECT 1 AS sin_evidencia',
  'SELECT * FROM information_schema.ABORTAR_HAY_INTENTOS_O_CUPOS_CONSERVAR_EVIDENCIA');
PREPARE g FROM @g; EXECUTE g; DEALLOCATE PREPARE g;

-- Orden inverso a 01.
SET @q = IF(@hay_lab = 1, 'DROP TABLE checkout_wg_reserva_lab', 'SELECT 1');
PREPARE q FROM @q; EXECUTE q; DEALLOCATE PREPARE q;
SET @q = IF(@hay_int = 1, 'DROP TABLE checkout_wg_intento', 'SELECT 1');
PREPARE q FROM @q; EXECUTE q; DEALLOCATE PREPARE q;

SET @hay_ck = (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'pedido' AND CONSTRAINT_NAME = 'ck_pedido_importe_por_camino');
SET @q = IF(@hay_ck = 1, 'ALTER TABLE pedido DROP CHECK ck_pedido_importe_por_camino', 'SELECT 1');
PREPARE q FROM @q; EXECUTE q; DEALLOCATE PREPARE q;
SET @hay_col = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'pedido' AND COLUMN_NAME = 'total_wg_centavos');
SET @q = IF(@hay_col = 1, 'ALTER TABLE pedido DROP COLUMN total_wg_centavos', 'SELECT 1');
PREPARE q FROM @q; EXECUTE q; DEALLOCATE PREPARE q;
-- total vuelve a NOT NULL con el MISMO tipo DECIMAL(10,2) (no hay nulos: lo exige el guard).
ALTER TABLE pedido MODIFY COLUMN total DECIMAL(10,2) NOT NULL;

SELECT 'revertido: correr 00-preflight.sql y comparar con la evidencia inicial' AS siguiente_paso;
