-- MANUAL. Sólo BACK verificada; no ejecutar en ERP ni automáticamente.
-- Columna nullable para no atribuir pedidos anteriores a un visitante que conozca su ID.
-- Aplicar antes de desplegar V1; synchronize permanece false.
ALTER TABLE pedido ADD COLUMN consumidor_hash CHAR(64)
  CHARACTER SET ascii COLLATE ascii_bin NULL;
-- La asociación se guarda en el mismo INSERT de pedido en back.
-- No modifica stock, pagos ni filas históricas. Rollback de código: conservar columna.
