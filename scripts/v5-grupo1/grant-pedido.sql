-- PROPUESTA. NO EJECUTADA. Solo mysql_wg_v5_descartable / UUID f8a42009-fa6d-11f1-af33-e68ee01c247e.
-- Exige autorizacion separada, preflight Docker, inspect-before y cuenta efectiva v5_test@%.
-- No ejecutar este archivo en otro cliente/servidor ni usar comodines de esquema.
GRANT UPDATE ON `we_tech_checkout_test`.`pedido` TO 'v5_test'@'%';
