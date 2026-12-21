-- MANUAL / NO EJECUTADA. Solo back de ensayo identificado. No ejecutar con --force.
-- Dependencias: pedido (esquema actual), E1-2C/D1 y checkout_wg_intento V4.
-- No requiere la migracion financiera V5; no modifica outbox ni datos NG.
-- DDL MySQL no es transaccional: detener aplicacion de ensayo, guardar SHOW CREATE
-- y verificar cada paso. UUID/hostname deben ser suministrados por el operador.
SET @wg_local_ok = COALESCE(DATABASE()='we_tech_checkout_test'
 AND @@server_uuid=@checkout_expected_uuid
 AND @checkout_expected_uuid REGEXP '^[a-fA-F0-9-]{36}$'
 AND @@hostname=@checkout_expected_hostname
 AND SUBSTRING_INDEX(VERSION(),'-',1)='8.0.46'
 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
      AND TABLE_NAME='pedido' AND COLUMN_NAME='total' AND DATA_TYPE='int'
      AND COLUMN_TYPE NOT LIKE '%unsigned%' AND COLUMN_DEFAULT IS NULL
      AND IS_NULLABLE='NO')=1
 AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
      AND TABLE_NAME IN ('pedido','checkout_wg_intento') AND ENGINE='InnoDB')=2
 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
      AND TABLE_NAME='pedido' AND COLUMN_NAME='id' AND DATA_TYPE='int'
      AND COLUMN_TYPE NOT LIKE '%unsigned%')=1
 AND NOT EXISTS(SELECT 1 FROM pedido WHERE erp_camino='WG')
 AND NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
      AND ((TABLE_NAME='pedido' AND COLUMN_NAME='total_wg_centavos')
        OR (TABLE_NAME='checkout_wg_intento' AND COLUMN_NAME='pedido_id'))),0);
SET @wg_local_guard = IF(@wg_local_ok,'SELECT 1 AS destino_wg_local_verificado',
 'SELECT * FROM information_schema.ABORTAR_WG_LOCAL_DESTINO_O_ESQUEMA');
PREPARE wg_local_guard FROM @wg_local_guard;
EXECUTE wg_local_guard;
DEALLOCATE PREPARE wg_local_guard;

-- total conserva INT y los valores NG. NULL solo permite representar WG sin
-- truncar centavos ni cargar un importe ficticio en un campo legado.
ALTER TABLE pedido
 MODIFY COLUMN total INT NULL,
 ADD COLUMN total_wg_centavos DECIMAL(32,0) NULL,
 ADD CONSTRAINT ck_pedido_importe_por_camino CHECK (
   (erp_camino='NG' AND total IS NOT NULL AND total_wg_centavos IS NULL) OR
   (erp_camino='WG' AND total IS NULL AND total_wg_centavos IS NOT NULL AND total_wg_centavos>0));

ALTER TABLE checkout_wg_intento
 ADD COLUMN pedido_id INT NULL,
 ADD UNIQUE KEY uq_checkout_wg_pedido (pedido_id),
 ADD CONSTRAINT fk_checkout_wg_pedido FOREIGN KEY (pedido_id) REFERENCES pedido(id)
 ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Verificacion manual: SHOW CREATE de ambas tablas; centinelas NG sin cambios;
-- replay concurrente produce una fila pedido y un enlace. No ejecutar en fase C.
-- Rollback de codigo: cerrar HTTP WG y conservar filas/reservas para conciliar.
-- No revertir el esquema ni borrar pedidos/intentos con operaciones inciertas.
