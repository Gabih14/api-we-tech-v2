-- Ejecutar en we_tech_back.
-- Estado para transferencias cuyo comprobante fue eliminado en el sistema de gestion.
ALTER TABLE pedido
  MODIFY COLUMN estado ENUM(
    'PENDIENTE',
    'APROBADO',
    'APROBADO_MANUAL',
    'CANCELADO',
    'CANCELADO_MANUAL',
    'ERROR_STOCK',
    'REQUIERE_ATENCION',
    'COMPROBANTE_ELIMINADO'
  ) NOT NULL DEFAULT 'PENDIENTE';
