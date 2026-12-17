-- MANUAL, NO EJECUTADA. Primera etapa interna de checkout; no altera tablas existentes.
-- Exclusivamente una NUEVA base de ensayo vacia. Cliente batch sin force/reconnect.
-- DBA debe identificar UUID/hostname y suministrar ambos por --init-command.
SET @checkout_destino_ok=COALESCE(DATABASE()='we_tech_checkout_test'
  AND LOWER(@@server_uuid)=LOWER(@checkout_expected_uuid)
  AND @checkout_expected_uuid REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  AND @@hostname=@checkout_expected_hostname
  AND SUBSTRING_INDEX(VERSION(),'-',1)='8.0.46'
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE())=0,0);
SET @checkout_guard_sql=IF(@checkout_destino_ok,'SELECT 1 AS destino_checkout_test_verificado',
  'SELECT * FROM information_schema.CHECKOUT_ABORT_DESTINO_NO_AUTORIZADO');
PREPARE checkout_guard FROM @checkout_guard_sql;
EXECUTE checkout_guard;
DEALLOCATE PREPARE checkout_guard;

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
  CONSTRAINT ck_checkout_wg_importe CHECK (total_centavos>0),
  CONSTRAINT ck_checkout_wg_test CHECK (LEFT(external_id,5)='test-')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- Sin FK, triggers, registro en AppModule, checkout NG ni despacho de outbox.
-- Rollback de codigo: dejar la tabla dormida; no borrar intentos con resultado incierto.
