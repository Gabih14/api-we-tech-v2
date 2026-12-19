-- READ ONLY. Manual use with the authorized ERP account/schema.
-- Does not read business records, change session settings or take row locks.
SELECT VERSION() AS mysql_version, DATABASE() AS selected_schema;
SELECT table_name, engine, table_collation
FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_name IN (
  'bas_moneda','cnt_asiento','cnt_movimiento','dm_espera','stk_atributo',
  'stk_atributo_arbol','stk_atributo_color_hex','stk_atributo_nodo','stk_deposito',
  'stk_existencia','stk_familia','stk_item','stk_precio','stock_reserva',
  'stock_reserva_evento','stock_reserva_item','sys_image','vta_cliente','vta_cobro',
  'vta_cobro_factura','vta_cobro_modo','vta_comprobante','vta_comprobante_asiento',
  'vta_comprobante_item','wetech_pedidos_web_acciones_log'
) ORDER BY table_name;
SELECT table_name,column_name,column_type,is_nullable,column_default,extra
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name IN (
  'stock_reserva','stock_reserva_item','stock_reserva_evento',
  'wetech_pedidos_web_acciones_log','stk_existencia'
) ORDER BY table_name,ordinal_position;
SELECT table_name,index_name,non_unique,seq_in_index,column_name
FROM information_schema.statistics
WHERE table_schema = DATABASE() AND table_name IN (
  'stock_reserva','stock_reserva_item','stock_reserva_evento',
  'wetech_pedidos_web_acciones_log','stk_existencia'
) ORDER BY table_name,index_name,seq_in_index;
