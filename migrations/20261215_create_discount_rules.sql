CREATE TABLE `discount_rule_set` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(120) NOT NULL,
  `status` enum('DRAFT','PUBLISHED','ARCHIVED') NOT NULL,
  `version_number` int NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  `published_at` datetime NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_discount_rule_set_version` (`version_number`)
) ENGINE=InnoDB;

CREATE TABLE `discount_rule` (
  `id` int NOT NULL AUTO_INCREMENT,
  `rule_set_id` int NOT NULL,
  `name` varchar(120) NOT NULL,
  `kind` enum('CATEGORY','CATEGORY_QUANTITY','INDIVIDUAL','COMBO') NOT NULL,
  `selector` json NULL,
  `enabled` boolean NOT NULL DEFAULT TRUE,
  PRIMARY KEY (`id`),
  KEY `ix_discount_rule_set` (`rule_set_id`),
  CONSTRAINT `fk_discount_rule_set` FOREIGN KEY (`rule_set_id`) REFERENCES `discount_rule_set` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE `discount_rule_tier` (
  `id` int NOT NULL AUTO_INCREMENT,
  `rule_id` int NOT NULL,
  `minimum_quantity` int NOT NULL,
  `maximum_quantity` int NULL,
  `online_percentage` decimal(5,2) NULL,
  `transfer_percentage` decimal(5,2) NULL,
  PRIMARY KEY (`id`),
  KEY `ix_discount_rule_tier_rule` (`rule_id`),
  CONSTRAINT `fk_discount_rule_tier_rule` FOREIGN KEY (`rule_id`) REFERENCES `discount_rule` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE `discount_combo_component` (
  `id` int NOT NULL AUTO_INCREMENT,
  `rule_id` int NOT NULL,
  `name` varchar(80) NOT NULL,
  `selector` json NOT NULL,
  `required_quantity` int NOT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_discount_combo_component_rule` (`rule_id`),
  CONSTRAINT `fk_discount_combo_component_rule` FOREIGN KEY (`rule_id`) REFERENCES `discount_rule` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE `discount_configuration` (
  `id` tinyint NOT NULL,
  `published_rule_set_id` int NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_discount_configuration_set` FOREIGN KEY (`published_rule_set_id`) REFERENCES `discount_rule_set` (`id`)
) ENGINE=InnoDB;

CREATE TABLE `discount_shadow_evaluation` (
  `id` char(36) NOT NULL,
  `source` enum('PEDIDO','WG_QUOTE') NOT NULL,
  `rule_set_id` int NULL,
  `payment_method` enum('online','transfer') NOT NULL,
  `status` enum('MATCH','DIFF','ERROR') NOT NULL,
  `legacy_subtotal` decimal(14,2) NOT NULL,
  `shadow_subtotal` decimal(14,2) NOT NULL,
  `difference_amount` decimal(14,2) NOT NULL,
  `detail` json NULL,
  `error` varchar(500) NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `ix_discount_shadow_lookup` (`created_at`,`source`,`status`),
  KEY `ix_discount_shadow_set` (`rule_set_id`),
  CONSTRAINT `fk_discount_shadow_set` FOREIGN KEY (`rule_set_id`) REFERENCES `discount_rule_set` (`id`)
) ENGINE=InnoDB;

INSERT INTO `discount_rule_set` (`id`,`name`,`status`,`version_number`,`published_at`)
VALUES (1,'Reglas hardcodeadas 2026-12-15','PUBLISHED',1,CURRENT_TIMESTAMP());
INSERT INTO `discount_configuration` (`id`,`published_rule_set_id`) VALUES (1,1);

INSERT INTO `discount_rule` (`id`,`rule_set_id`,`name`,`kind`,`selector`,`enabled`) VALUES
(1,1,'Filamentos base - FILAMENTO 3D','CATEGORY',JSON_OBJECT('category','FILAMENTO 3D'),TRUE),
(2,1,'Filamentos base - FILAMENTOS','CATEGORY',JSON_OBJECT('category','FILAMENTOS'),TRUE),
(3,1,'Filamentos elegibles 1kg - FILAMENTO 3D','CATEGORY_QUANTITY',JSON_OBJECT('category','FILAMENTO 3D','anyOf',JSON_ARRAY(
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','3n3','Material','PLA'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','Grilon3','Material','PLA'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','Grilon3','Material','PLA Boutique'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','GST3D','Material','PLA'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','GST3D','Material','PLA+'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','Hellbot','Material','PLA'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','3nMax','Material','PLA+ Matte'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','Fremover','Material','High Speed PLA'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','Fremover','Material','High Speed PLA Matte'),'netWeightGrams',1000),
 JSON_OBJECT('attributes',JSON_OBJECT('Marca','Elegoo','Material','PLA'),'netWeightGrams',1000))),TRUE),
(5,1,'Vaso aluminio 500 ml','CATEGORY_QUANTITY',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('VASO-ALUM-500ML')),JSON_OBJECT('parentSkus',JSON_ARRAY('VASO-ALUM-500ML')))),TRUE),
(6,1,'Vaso aluminio 600 ml','CATEGORY_QUANTITY',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('VASO-ALUM-600ML')),JSON_OBJECT('parentSkus',JSON_ARRAY('VASO-ALUM-600ML')))),TRUE),
(7,1,'Vaso aluminio 1 litro','CATEGORY_QUANTITY',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('VASO-ALUM-1L')),JSON_OBJECT('parentSkus',JSON_ARRAY('VASO-ALUM-1L')))),TRUE),
(8,1,'Mate aluminio 140 ml','CATEGORY_QUANTITY',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('MATE-ALUM-140')),JSON_OBJECT('parentSkus',JSON_ARRAY('MATE-ALUM-140')))),TRUE),
(9,1,'Inserto mate','CATEGORY_QUANTITY',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('INS-MATE-BLAN','INS-MATE-NEGR')),JSON_OBJECT('parentSkus',JSON_ARRAY('INS-MATE-GENE')))),TRUE),
(10,1,'Inserto taza','CATEGORY_QUANTITY',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('INS-TAZA-NEGR')),JSON_OBJECT('parentSkus',JSON_ARRAY('INS-TAZA-GENE')))),TRUE),
(11,1,'Inserto Milkshake','CATEGORY_QUANTITY',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('INS-VASO-MILK')),JSON_OBJECT('parentSkus',JSON_ARRAY('INS-VASO-MILK-GENE')))),TRUE),
(12,1,'Combo mate y bombilla','COMBO',NULL,TRUE);

INSERT INTO `discount_rule` (`id`,`rule_set_id`,`name`,`kind`,`selector`,`enabled`)
SELECT 4,1,'Filamentos elegibles 1kg - FILAMENTOS','CATEGORY_QUANTITY',
 JSON_SET(`selector`,'$.category','FILAMENTOS'),TRUE
FROM `discount_rule` WHERE `id`=3;

INSERT INTO `discount_rule_tier` (`rule_id`,`minimum_quantity`,`maximum_quantity`,`online_percentage`,`transfer_percentage`) VALUES
(1,1,NULL,NULL,15),(2,1,NULL,NULL,15),
(3,1,4,NULL,15),(3,5,9,NULL,17),(3,10,49,NULL,20),(3,50,NULL,NULL,22),
(4,1,4,NULL,15),(4,5,9,NULL,17),(4,10,49,NULL,20),(4,50,NULL,NULL,22),
(5,1,9,NULL,15),(5,10,NULL,NULL,21.29),
(6,1,9,NULL,15),(6,10,NULL,NULL,22.72),
(7,1,9,NULL,15),(7,10,NULL,NULL,19.60),
(8,1,9,NULL,15),(8,10,NULL,NULL,22.72),
(9,1,9,NULL,15),(9,10,NULL,NULL,27.20),
(10,1,9,NULL,15),(10,10,NULL,NULL,25.64),
(11,1,9,NULL,15),(11,10,NULL,NULL,32.01),
(12,1,9,NULL,25),(12,10,NULL,NULL,35);

INSERT INTO `discount_combo_component` (`rule_id`,`name`,`selector`,`required_quantity`) VALUES
(12,'mate',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('INS-MATE-BLAN','INS-MATE-NEGR')))),1),
(12,'bombilla',JSON_OBJECT('category','COMPLEMENTOS PARA IMPRESION 3D','anyOf',JSON_ARRAY(JSON_OBJECT('skus',JSON_ARRAY('INS-BOMB-NEGR')))),1);
