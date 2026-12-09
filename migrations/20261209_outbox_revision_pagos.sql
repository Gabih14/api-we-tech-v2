-- Sólo con autorización en BACK_DB_NAME y después de verificar el esquema
-- y 20261207_create_erp_outbox.sql. No ejecutar desde la aplicación.
-- Las filas sin pedido/camino son exclusivamente REVISION, nunca despachables.
ALTER TABLE erp_outbox
  MODIFY COLUMN pedido_id INT NULL,
  MODIFY COLUMN erp_camino VARCHAR(2) NULL;
