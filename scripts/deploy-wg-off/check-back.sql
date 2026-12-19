-- READ ONLY. Run manually with an authorized account, selecting BACK_DB_NAME.
-- No rows containing clients, payments, addresses or payloads are returned.
SELECT VERSION() AS mysql_version, DATABASE() AS selected_schema;

SELECT required.table_name,
       CASE WHEN actual.table_name IS NULL THEN 'MISSING' ELSE 'PRESENT' END AS result,
       actual.engine, actual.table_collation
FROM (
  SELECT 'pedido' AS table_name UNION ALL SELECT 'pedido_item'
  UNION ALL SELECT 'erp_outbox' UNION ALL SELECT 'cliente_direccion_link'
  UNION ALL SELECT 'discount_rule_set' UNION ALL SELECT 'discount_rule'
  UNION ALL SELECT 'discount_rule_tier' UNION ALL SELECT 'discount_combo_component'
  UNION ALL SELECT 'discount_configuration' UNION ALL SELECT 'discount_shadow_evaluation'
) AS required
LEFT JOIN information_schema.tables AS actual
  ON actual.table_schema = DATABASE() AND actual.table_name = required.table_name
ORDER BY required.table_name;

SELECT table_name, column_name, column_type, is_nullable, column_default,
       character_set_name, collation_name, extra
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name IN (
  'pedido', 'pedido_item', 'erp_outbox', 'cliente_direccion_link',
  'discount_rule_set', 'discount_rule', 'discount_rule_tier',
  'discount_combo_component', 'discount_configuration', 'discount_shadow_evaluation'
)
ORDER BY table_name, ordinal_position;

SELECT table_name, index_name, non_unique, seq_in_index, column_name, sub_part
FROM information_schema.statistics
WHERE table_schema = DATABASE() AND table_name IN (
  'pedido', 'pedido_item', 'erp_outbox', 'cliente_direccion_link',
  'discount_rule_set', 'discount_rule', 'discount_rule_tier',
  'discount_combo_component', 'discount_configuration', 'discount_shadow_evaluation'
)
ORDER BY table_name, index_name, seq_in_index;

SELECT table_name, column_name, referenced_table_name, referenced_column_name
FROM information_schema.key_column_usage
WHERE table_schema = DATABASE() AND referenced_table_name IS NOT NULL
ORDER BY table_name, constraint_name, ordinal_position;

-- Same information already accessed by NG shadow, without commercial payloads.
-- Run this final SELECT only after the table check says PRESENT.
SELECT id, published_rule_set_id FROM discount_configuration;
