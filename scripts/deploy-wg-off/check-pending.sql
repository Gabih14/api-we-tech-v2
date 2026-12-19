-- OPTIONAL READ ONLY aggregates. First verify all referenced columns exist.
-- Run on BACK only, before and after a separately authorized publication.
-- These are totals, not proof of delivery/retry by Nave.
SELECT erp_camino, metodo_pago, estado, COUNT(*) AS records
FROM pedido GROUP BY erp_camino, metodo_pago, estado;
SELECT erp_camino, tipo, estado, accion, COUNT(*) AS records
FROM erp_outbox GROUP BY erp_camino, tipo, estado, accion;
