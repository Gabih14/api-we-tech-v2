-- Ejecutar en we_tech_back junto con el backend de descuentos 2026-12-19.
-- Publica una copia del conjunto vigente; no modifica reglas ni evaluaciones historicas.
DELIMITER $$
CREATE PROCEDURE migrate_20261219_complement_discounts()
main: BEGIN
  DECLARE source_set INT DEFAULT NULL;
  DECLARE target_set INT;
  DECLARE next_version INT;
  DECLARE source_rule INT;
  DECLARE target_rule INT;
  DECLARE finished BOOLEAN DEFAULT FALSE;
  DECLARE rules_cursor CURSOR FOR
    SELECT id FROM discount_rule WHERE rule_set_id = source_set ORDER BY id;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET finished = TRUE;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  START TRANSACTION;
  SELECT published_rule_set_id INTO source_set
  FROM discount_configuration WHERE id = 1 FOR UPDATE;
  IF source_set IS NULL OR NOT EXISTS (
    SELECT 1 FROM discount_rule_set WHERE id = source_set AND status = 'PUBLISHED'
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No published discount rule set';
  END IF;

  -- Repetir inmediatamente no publica otra version.
  IF EXISTS (
    SELECT 1 FROM discount_rule_set
    WHERE id = source_set AND name = 'Reglas sombra - complementos 2026-12-19'
  ) THEN
    COMMIT;
    LEAVE main;
  END IF;

  -- Identifica las reglas iniciales por nombre y tipo, nunca por sus IDs.
  IF (SELECT COUNT(*) FROM discount_rule
      WHERE rule_set_id = source_set AND enabled = TRUE
        AND ((kind = 'CATEGORY_QUANTITY'
          AND JSON_UNQUOTE(JSON_EXTRACT(selector, '$.category')) = 'COMPLEMENTOS PARA IMPRESION 3D'
          AND name IN ('Vaso aluminio 500 ml', 'Vaso aluminio 600 ml',
            'Vaso aluminio 1 litro', 'Mate aluminio 140 ml',
            'Inserto mate', 'Inserto taza', 'Inserto Milkshake'))
          OR (kind = 'COMBO' AND name = 'Combo mate y bombilla'))) <> 8 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Expected 8 complement rules; review published configuration';
  END IF;

  SELECT COALESCE(MAX(version_number), 0) + 1 INTO next_version FROM discount_rule_set;
  INSERT INTO discount_rule_set (name, status, version_number, published_at)
  VALUES ('Reglas sombra - complementos 2026-12-19', 'DRAFT', next_version, NULL);
  SET target_set = LAST_INSERT_ID();

  OPEN rules_cursor;
  copy_rules: LOOP
    FETCH rules_cursor INTO source_rule;
    IF finished THEN LEAVE copy_rules; END IF;
    INSERT INTO discount_rule (rule_set_id, name, kind, selector, enabled)
    SELECT target_set, name, kind, selector, enabled FROM discount_rule WHERE id = source_rule;
    SET target_rule = LAST_INSERT_ID();
    INSERT INTO discount_rule_tier
      (rule_id, minimum_quantity, maximum_quantity, online_percentage, transfer_percentage)
    SELECT target_rule, minimum_quantity, maximum_quantity, online_percentage, transfer_percentage
    FROM discount_rule_tier WHERE rule_id = source_rule;
    INSERT INTO discount_combo_component (rule_id, name, selector, required_quantity)
    SELECT target_rule, name, selector, required_quantity
    FROM discount_combo_component WHERE rule_id = source_rule;
  END LOOP;
  CLOSE rules_cursor;

  DELETE t FROM discount_rule_tier t
  JOIN discount_rule r ON r.id = t.rule_id
  WHERE r.rule_set_id = target_set AND r.enabled = TRUE
    AND ((r.kind = 'CATEGORY_QUANTITY'
      AND JSON_UNQUOTE(JSON_EXTRACT(r.selector, '$.category')) = 'COMPLEMENTOS PARA IMPRESION 3D'
      AND r.name IN ('Vaso aluminio 500 ml', 'Vaso aluminio 600 ml',
        'Vaso aluminio 1 litro', 'Mate aluminio 140 ml',
        'Inserto mate', 'Inserto taza', 'Inserto Milkshake'))
      OR (r.kind = 'COMBO' AND r.name = 'Combo mate y bombilla'));

  INSERT INTO discount_rule_tier
    (rule_id, minimum_quantity, maximum_quantity, online_percentage, transfer_percentage)
  SELECT id, 10, NULL, NULL,
    CASE name
      WHEN 'Vaso aluminio 500 ml' THEN 7.4
      WHEN 'Vaso aluminio 600 ml' THEN 9.1
      WHEN 'Vaso aluminio 1 litro' THEN 5.4
      WHEN 'Mate aluminio 140 ml' THEN 9.1
      WHEN 'Inserto mate' THEN 14.3
      WHEN 'Inserto taza' THEN 12.5
      WHEN 'Inserto Milkshake' THEN 20
    END
  FROM discount_rule
  WHERE rule_set_id = target_set AND enabled = TRUE AND kind = 'CATEGORY_QUANTITY'
    AND JSON_UNQUOTE(JSON_EXTRACT(selector, '$.category')) = 'COMPLEMENTOS PARA IMPRESION 3D'
    AND name IN ('Vaso aluminio 500 ml', 'Vaso aluminio 600 ml',
      'Vaso aluminio 1 litro', 'Mate aluminio 140 ml',
      'Inserto mate', 'Inserto taza', 'Inserto Milkshake');

  INSERT INTO discount_rule_tier
    (rule_id, minimum_quantity, maximum_quantity, online_percentage, transfer_percentage)
  SELECT id, 1, 9, NULL, 11.7 FROM discount_rule
  WHERE rule_set_id = target_set AND enabled = TRUE AND kind = 'COMBO' AND name = 'Combo mate y bombilla'
  UNION ALL
  SELECT id, 10, NULL, NULL, 23.5 FROM discount_rule
  WHERE rule_set_id = target_set AND enabled = TRUE AND kind = 'COMBO' AND name = 'Combo mate y bombilla';

  UPDATE discount_rule_set SET status = 'ARCHIVED' WHERE id = source_set;
  UPDATE discount_rule_set SET status = 'PUBLISHED', published_at = CURRENT_TIMESTAMP()
  WHERE id = target_set;
  UPDATE discount_configuration SET published_rule_set_id = target_set WHERE id = 1;
  COMMIT;
END$$
DELIMITER ;
CALL migrate_20261219_complement_discounts();
DROP PROCEDURE migrate_20261219_complement_discounts;
