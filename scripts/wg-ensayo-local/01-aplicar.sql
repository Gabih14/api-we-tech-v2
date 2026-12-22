-- PASO 01 — APLICAR. NO EJECUTADO. Requiere autorizacion explicita.
-- Destino UNICO: copia descartable we_tech_back_pruebas_191 (servicio Windows
-- MySQL80Pruebas, 127.0.0.1:3309). Antes: 00-preflight.sql y respaldo (doc §2).
--
-- Contenido = 20261212_create_checkout_wg_intento.sql
--           + 20261218_checkout_wg_pedido_local.sql ADAPTADA: pedido.total sigue
--             DECIMAL(10,2) (la original hace MODIFY total INT y truncaria importes)
--           + tabla del limite de reserva unica de laboratorio.
-- DDL MySQL no es transaccional: cada sentencia confirma sola. Si una falla,
-- detenerse, correr 02-postcheck.sql y decidir con 03-revertir.sql o el respaldo.
-- Ejecutar en batch, sin --force (ver doc).

SET @ensayo_ok = COALESCE(
      DATABASE() = 'we_tech_back_pruebas_191'
  AND @@server_uuid = '72f151a5-fe38-11f1-832f-1c697a4eef59'
  AND @@hostname = 'WETECH-TER-ADMIN'
  AND @@port = 3309
  AND SUBSTRING_INDEX(VERSION(), '-', 1) = '8.0.46'
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'pedido' AND COLUMN_NAME = 'total'
        AND COLUMN_TYPE = 'decimal(10,2)' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT IS NULL) = 1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'pedido' AND COLUMN_NAME = 'id' AND COLUMN_TYPE = 'int') = 1
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME IN ('checkout_wg_intento', 'checkout_wg_reserva_lab')) = 0
  AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'pedido' AND COLUMN_NAME = 'total_wg_centavos')
  AND NOT EXISTS (SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE())
  AND NOT EXISTS (SELECT 1 FROM pedido WHERE erp_camino = 'WG' OR total IS NULL),
  0);
SET @ensayo_guard = IF(@ensayo_ok, 'SELECT 1 AS destino_ensayo_pruebas_191_verificado',
  'SELECT * FROM information_schema.ABORTAR_DESTINO_O_ESQUEMA_NO_ES_PRUEBAS_191');
PREPARE ensayo_guard FROM @ensayo_guard;
EXECUTE ensayo_guard;
DEALLOCATE PREPARE ensayo_guard;

-- 1. V4 (identico a 20261212).
CREATE TABLE checkout_wg_intento (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  ambito_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  solicitud_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  estado VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  solicitud JSON NOT NULL,
  cotizacion JSON NOT NULL,
  total_centavos DECIMAL(32,0) NOT NULL,
  reserva JSON NULL,
  pago JSON NULL,
  error JSON NULL,
  creado_ms BIGINT UNSIGNED NOT NULL,
  actualizado_ms BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_checkout_wg_clave (clave_hash),
  UNIQUE KEY uq_checkout_wg_external (external_id),
  CONSTRAINT ck_checkout_wg_estado CHECK (estado IN ('COTIZADO','RESERVANDO','RESERVA_INCIERTA',
    'RESERVADO','RESERVA_RECHAZADA','VENCIDO','INICIANDO_PAGO','PAGO_INCIERTO','PAGO_PREPARADO','REVISION')),
  CONSTRAINT ck_checkout_wg_importe CHECK (total_centavos > 0),
  CONSTRAINT ck_checkout_wg_test CHECK (LEFT(external_id, 5) = 'test-')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Pedido local (20261218 adaptada): conserva DECIMAL(10,2), solo admite NULL.
ALTER TABLE pedido
  MODIFY COLUMN total DECIMAL(10,2) NULL,
  ADD COLUMN total_wg_centavos DECIMAL(32,0) NULL,
  ADD CONSTRAINT ck_pedido_importe_por_camino CHECK (
    (erp_camino = 'NG' AND total IS NOT NULL AND total_wg_centavos IS NULL) OR
    (erp_camino = 'WG' AND total IS NULL AND total_wg_centavos IS NOT NULL AND total_wg_centavos > 0));

ALTER TABLE checkout_wg_intento
  ADD COLUMN pedido_id INT NULL,
  ADD UNIQUE KEY uq_checkout_wg_pedido (pedido_id),
  ADD CONSTRAINT fk_checkout_wg_pedido FOREIGN KEY (pedido_id) REFERENCES pedido(id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 3. Limite de reserva unica (src/erp/checkout-wg/reserva-lab.limite.ts).
--    Una fila por autorizacion; el backend solo tiene SELECT e INSERT aqui.
CREATE TABLE checkout_wg_reserva_lab (
  autorizacion VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  intento_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  creado_ms BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (autorizacion),
  UNIQUE KEY uq_reserva_lab_intento (intento_id),
  UNIQUE KEY uq_reserva_lab_external (external_id),
  CONSTRAINT fk_reserva_lab_intento FOREIGN KEY (intento_id) REFERENCES checkout_wg_intento(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_reserva_lab_autorizacion CHECK (autorizacion REGEXP '^lab-[a-z0-9][a-z0-9-]{3,58}$'),
  CONSTRAINT ck_reserva_lab_test CHECK (LEFT(external_id, 5) = 'test-')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SELECT 'aplicado: correr 02-postcheck.sql' AS siguiente_paso;
