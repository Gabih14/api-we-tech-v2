-- MANUAL, NO EJECUTADA. Solo ensayo back aislado MySQL 8; nunca ERP/produccion.
-- Requiere V4 checkout_wg_intento y esquemas pedido/erp_outbox aprobados, incluida
-- 20261209_outbox_revision_pagos.sql (pedido_id nullable). No importa datos NG.
-- DBA suministra @v5_expected_uuid y @v5_expected_hostname por init-command.
SET @v5_destino_ok=COALESCE(DATABASE()='we_tech_checkout_test'
  AND LOWER(@@server_uuid)=LOWER(@v5_expected_uuid)
  AND @v5_expected_uuid REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  AND @@hostname=@v5_expected_hostname
  AND SUBSTRING_INDEX(VERSION(),'-',1)='8.0.46'
  AND (SELECT COUNT(*) FROM information_schema.TABLES
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('checkout_wg_intento','pedido','erp_outbox') AND ENGINE='InnoDB')=3
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='checkout_wg_intento'
         AND COLUMN_NAME='id' AND DATA_TYPE='char' AND CHARACTER_MAXIMUM_LENGTH=36 AND COLLATION_NAME='ascii_bin')=1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('pedido','erp_outbox')
         AND COLUMN_NAME='id' AND DATA_TYPE='int' AND COLUMN_TYPE NOT LIKE '%unsigned%')=2
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='erp_outbox'
         AND COLUMN_NAME='pedido_id' AND IS_NULLABLE='YES')=1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='erp_outbox'
         AND COLUMN_NAME='accion' AND DATA_TYPE='varchar' AND CHARACTER_MAXIMUM_LENGTH>=14)=1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='erp_outbox'
         AND COLUMN_NAME IN ('clave_pago','erp_camino'))=2
  AND (SELECT COUNT(*) FROM information_schema.TABLES
       WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='checkout_wg_pago')=0,0);
SET @v5_guard_sql=IF(@v5_destino_ok,'SELECT 1 AS destino_financiero_test_verificado',
  'SELECT * FROM information_schema.V5_ABORT_DESTINO_NO_AUTORIZADO');
PREPARE v5_guard FROM @v5_guard_sql;
EXECUTE v5_guard;
DEALLOCATE PREPARE v5_guard;

CREATE TABLE checkout_wg_pago (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_operacion CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  clave_referencia CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  conflicto_con CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  intento_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  pedido_id INT NULL,
  outbox_id INT NULL,
  external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  importe_centavos DECIMAL(32,0) NOT NULL,
  evidencia JSON NOT NULL,
  estado VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  recibido_wg BOOLEAN NOT NULL DEFAULT FALSE,
  ultimo_http SMALLINT NULL,
  ultimo_motivo VARCHAR(100) NULL,
  creado_ms BIGINT UNSIGNED NOT NULL,
  actualizado_ms BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_checkout_pago_operacion (clave_operacion),
  UNIQUE KEY uq_checkout_pago_referencia (clave_referencia),
  UNIQUE KEY uq_checkout_pago_outbox (outbox_id),
  KEY idx_checkout_pago_intento (intento_id),
  KEY idx_checkout_pago_pedido (pedido_id),
  KEY idx_checkout_pago_external (external_id),
  KEY idx_checkout_pago_estado (estado),
  KEY idx_checkout_pago_conflicto (conflicto_con),
  CONSTRAINT fk_checkout_pago_intento FOREIGN KEY (intento_id) REFERENCES checkout_wg_intento(id) ON DELETE RESTRICT,
  CONSTRAINT fk_checkout_pago_pedido FOREIGN KEY (pedido_id) REFERENCES pedido(id) ON DELETE RESTRICT,
  CONSTRAINT fk_checkout_pago_outbox FOREIGN KEY (outbox_id) REFERENCES erp_outbox(id) ON DELETE RESTRICT,
  CONSTRAINT fk_checkout_pago_conflicto FOREIGN KEY (conflicto_con) REFERENCES checkout_wg_pago(id) ON DELETE RESTRICT,
  CONSTRAINT ck_checkout_pago_importe CHECK (importe_centavos>0),
  CONSTRAINT ck_checkout_pago_estado CHECK (estado IN ('PENDIENTE_WG','INCIERTO_WG','GUARDADO_WG','RECIBIDO_WG','REVISION')),
  CONSTRAINT ck_checkout_pago_conflicto CHECK (
    (conflicto_con IS NULL AND clave_operacion IS NOT NULL AND clave_referencia IS NOT NULL)
    OR (conflicto_con IS NOT NULL AND clave_operacion IS NULL AND clave_referencia IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- No ALTER de pedido, intento ni outbox. accion existente VARCHAR(14) admite V5_*.
-- Los UNIQUE/FK se validan con MySQL descartable antes de usar datos de prueba.
-- Ejecutar sin --force ni reconexion automatica. Si falla un guard, detener cliente.
-- Rollback de codigo: conservar fondos/evidencias y no despachar acciones V5_* con
-- un worker antiguo sin su filtro. No borrar esta tabla ni quitar UNIQUE/FK.
