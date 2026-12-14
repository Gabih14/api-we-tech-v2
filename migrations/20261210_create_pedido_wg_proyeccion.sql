-- MANUAL. Sólo BACK_DB_NAME verificada, MySQL 8.0.16+ e InnoDB.
-- Después de las migraciones actuales C + D1. No cambia filas de pedido/outbox.
CREATE TABLE pedido_wg_proyeccion (
  pedido_id INT NOT NULL,
  fuente VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  secuencia BIGINT UNSIGNED NOT NULL,
  token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  iniciada_en_ms BIGINT UNSIGNED NOT NULL,
  finalizada_en_ms BIGINT UNSIGNED NULL,
  estado VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  observacion JSON NULL,
  ultima_valida JSON NULL,
  valida_en_ms BIGINT UNSIGNED NULL,
  error JSON NULL,
  error_en_ms BIGINT UNSIGNED NULL,
  resultado_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (pedido_id, fuente),
  UNIQUE KEY uq_pedido_wg_proyeccion_external_fuente (external_id, fuente),
  CONSTRAINT fk_pedido_wg_proyeccion_pedido FOREIGN KEY (pedido_id) REFERENCES pedido(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_pedido_wg_proyeccion_fuente CHECK (fuente IN ('PEDIDO', 'COMPROBANTE_VIGENTE')),
  CONSTRAINT ck_pedido_wg_proyeccion_estado CHECK (estado IN ('EN_CURSO', 'VALIDO', 'REVISION', 'ERROR')),
  CONSTRAINT ck_pedido_wg_proyeccion_secuencia CHECK (secuencia > 0),
  CONSTRAINT ck_pedido_wg_proyeccion_hash CHECK ((finalizada_en_ms IS NULL) = (resultado_hash IS NULL)),
  CONSTRAINT ck_pedido_wg_proyeccion_valida CHECK ((ultima_valida IS NULL) = (valida_en_ms IS NULL)),
  CONSTRAINT ck_pedido_wg_proyeccion_error CHECK ((error IS NULL) = (error_en_ms IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- La FK identifica al padre; los triggers garantizan WG e identidad incluso
-- frente a SQL que omita el servicio. No hay escrituras de datos desde triggers.
DELIMITER $$
CREATE TRIGGER pedido_wg_proyeccion_bi BEFORE INSERT ON pedido_wg_proyeccion FOR EACH ROW
BEGIN
  DECLARE camino VARCHAR(2);
  DECLARE referencia VARCHAR(255);
  SELECT erp_camino, external_id INTO camino, referencia FROM pedido WHERE id = NEW.pedido_id FOR SHARE;
  IF camino IS NULL OR camino <> 'WG' OR NOT (BINARY referencia <=> BINARY NEW.external_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Proyeccion requiere pedido WG con identidad coincidente';
  END IF;
END$$
CREATE TRIGGER pedido_wg_proyeccion_bu BEFORE UPDATE ON pedido_wg_proyeccion FOR EACH ROW
BEGIN
  DECLARE camino VARCHAR(2);
  DECLARE referencia VARCHAR(255);
  SELECT erp_camino, external_id INTO camino, referencia FROM pedido WHERE id = NEW.pedido_id FOR SHARE;
  IF NEW.pedido_id <> OLD.pedido_id OR NEW.fuente <> OLD.fuente OR NOT (BINARY NEW.external_id <=> BINARY OLD.external_id)
     OR camino IS NULL OR camino <> 'WG' OR NOT (BINARY referencia <=> BINARY NEW.external_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No se permite cambiar identidad o camino de proyeccion WG';
  END IF;
END$$
CREATE TRIGGER pedido_wg_proyeccion_parent_bu BEFORE UPDATE ON pedido FOR EACH ROW
BEGIN
  DECLARE proyectado INT DEFAULT NULL;
  IF OLD.erp_camino = 'WG' AND (NEW.erp_camino <> 'WG' OR NOT (BINARY NEW.external_id <=> BINARY OLD.external_id)) THEN
    SELECT pedido_id INTO proyectado FROM pedido_wg_proyeccion WHERE pedido_id = OLD.id LIMIT 1 FOR SHARE;
    IF proyectado IS NOT NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Pedido con proyeccion WG conserva camino e identidad';
    END IF;
  END IF;
END$$
DELIMITER ;
