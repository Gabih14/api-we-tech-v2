-- Ejecutar en we_tech_back despues de 20261221_update_hellbot_pen_discount.sql.
-- Publica una copia del conjunto vigente; no modifica evaluaciones historicas.
DELIMITER $$
CREATE PROCEDURE migrate_20261222_restore_hellbot_pen_discount()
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

  -- Repetirla con el 6,38% ya publicado no crea otra version.
  IF EXISTS (
    SELECT 1 FROM discount_rule r JOIN discount_rule_tier t ON t.rule_id = r.id
    WHERE r.rule_set_id = source_set AND r.enabled = TRUE AND r.kind = 'INDIVIDUAL'
      AND r.selector = JSON_OBJECT(
        'category', 'COMPLEMENTOS PARA IMPRESION 3D',
        'anyOf', JSON_ARRAY(JSON_OBJECT('skuPrefixes', JSON_ARRAY('HB-LAPIZ3D-')))
      )
      AND t.minimum_quantity = 1 AND t.maximum_quantity IS NULL
      AND t.online_percentage IS NULL AND t.transfer_percentage = 6.38
      AND (SELECT COUNT(*) FROM discount_rule_tier WHERE rule_id = r.id) = 1
  ) THEN
    COMMIT;
    LEAVE main;
  END IF;

  IF (SELECT COUNT(*)
      FROM discount_rule r JOIN discount_rule_tier t ON t.rule_id = r.id
      WHERE r.rule_set_id = source_set AND r.enabled = TRUE AND r.kind = 'INDIVIDUAL'
        AND r.selector = JSON_OBJECT(
          'category', 'COMPLEMENTOS PARA IMPRESION 3D',
          'anyOf', JSON_ARRAY(JSON_OBJECT('skuPrefixes', JSON_ARRAY('HB-LAPIZ3D-')))
        )
        AND t.minimum_quantity = 1 AND t.maximum_quantity IS NULL
        AND t.online_percentage IS NULL
        AND (SELECT COUNT(*) FROM discount_rule_tier WHERE rule_id = r.id) = 1
  ) <> 1 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Expected one Hellbot 3D pen rule; review published configuration';
  END IF;

  SELECT COALESCE(MAX(version_number), 0) + 1 INTO next_version FROM discount_rule_set;
  INSERT INTO discount_rule_set (name, status, version_number, published_at)
  VALUES ('Reglas sombra - lapices 3D Hellbot 6,38% 2026-12-22', 'DRAFT', next_version, NULL);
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

  UPDATE discount_rule r JOIN discount_rule_tier t ON t.rule_id = r.id
  SET r.name = 'Lapices 3D Hellbot - transferencia 6,38%',
      t.transfer_percentage = 6.38
  WHERE r.rule_set_id = target_set AND r.enabled = TRUE AND r.kind = 'INDIVIDUAL'
    AND r.selector = JSON_OBJECT(
      'category', 'COMPLEMENTOS PARA IMPRESION 3D',
      'anyOf', JSON_ARRAY(JSON_OBJECT('skuPrefixes', JSON_ARRAY('HB-LAPIZ3D-')))
    )
    AND t.minimum_quantity = 1 AND t.maximum_quantity IS NULL
    AND t.online_percentage IS NULL;

  UPDATE discount_rule_set SET status = 'ARCHIVED' WHERE id = source_set;
  UPDATE discount_rule_set SET status = 'PUBLISHED', published_at = CURRENT_TIMESTAMP()
  WHERE id = target_set;
  UPDATE discount_configuration SET published_rule_set_id = target_set WHERE id = 1;
  COMMIT;
END$$
DELIMITER ;
CALL migrate_20261222_restore_hellbot_pen_discount();
DROP PROCEDURE migrate_20261222_restore_hellbot_pen_discount;
