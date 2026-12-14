-- Probado en motor descartable. Solo para bases de prueba VACIAS y MySQL 8.0.46.
SET @wg_catalogo_destino_ok = COALESCE(
  DATABASE() = 'mdz3dstore_test' AND DATABASE() NOT IN ('mdz3dstore','we_tech_back')
  AND @wg_catalogo_expected_uuid REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  AND LOWER(@@server_uuid) = LOWER(@wg_catalogo_expected_uuid)
  AND @@hostname = @wg_catalogo_expected_hostname
  AND SUBSTRING_INDEX(VERSION(),'-',1) = '8.0.46'
  AND (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('mdz3dstore','we_tech_back')) = 0
  AND (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('mdz3dstore_test','we_tech_back_test')) = 2
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test')) = 0
  AND (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test')) = 0
  AND (SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA IN ('mdz3dstore_test','we_tech_back_test')) = 0, 0);
SET @wg_catalogo_guard_sql = IF(@wg_catalogo_destino_ok,'SELECT 1 AS destino_prueba_vacio_verificado',
  'SELECT * FROM information_schema.WG_ABORT_DESTINO_NO_AUTORIZADO');
PREPARE wg_catalogo_guard FROM @wg_catalogo_guard_sql;
EXECUTE wg_catalogo_guard;
DEALLOCATE PREPARE wg_catalogo_guard;
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';

-- DDL definido desde las entidades, NO dump de MySQL 5.5. Sin IF NOT EXISTS.
CREATE TABLE mdz3dstore_test.stk_familia (
  id VARCHAR(20) NOT NULL PRIMARY KEY, descripcion VARCHAR(50) NULL,
  version_formula VARCHAR(5) NULL, version_receta VARCHAR(5) NULL,
  version_especif VARCHAR(5) NULL, version_proceso VARCHAR(5) NULL, orden INT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mdz3dstore_test.bas_moneda (
  id VARCHAR(5) NOT NULL PRIMARY KEY, nombre VARCHAR(25) NULL, simbolo CHAR(3) NULL,
  cotizacion DECIMAL(10,4) NULL, color VARCHAR(11) NULL, icono BLOB NULL, orden INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mdz3dstore_test.stk_deposito (
  id VARCHAR(20) NOT NULL PRIMARY KEY, descripcion VARCHAR(50) NULL, direccion VARCHAR(50) NULL,
  existencia_lote TINYINT(1) NULL DEFAULT 0, lote_existencia TINYINT(1) NULL DEFAULT 0, orden INT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mdz3dstore_test.stk_item (
  id VARCHAR(20) NOT NULL PRIMARY KEY, descripcion VARCHAR(2048) NULL,
  presentacion VARCHAR(100) NULL, notas TEXT NULL,
  tipo ENUM('PT','SE','MP','CP','BU','S','C','E','X') NULL,
  grupo VARCHAR(50) NULL, subgrupo VARCHAR(50) NULL, familia VARCHAR(20) NULL,
  visible BIT(1) NULL DEFAULT b'1', foto BLOB NULL, is_padre TINYINT(1) NULL DEFAULT 0, id_padre VARCHAR(20) NULL,
  KEY ix_item_grupo (grupo), KEY ix_item_subgrupo (subgrupo), KEY ix_item_padre (id_padre),
  CONSTRAINT fk_cat_item_familia FOREIGN KEY (familia) REFERENCES mdz3dstore_test.stk_familia(id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mdz3dstore_test.stk_precio (
  lista VARCHAR(20) NOT NULL DEFAULT '', item VARCHAR(20) NOT NULL DEFAULT '',
  precio DECIMAL(14,4) NULL DEFAULT 0, preciovta DECIMAL(14,4) NULL,
  ganancia DECIMAL(6,2) NULL, utilidad DECIMAL(6,2) NULL, ivainc TINYINT(1) NULL,
  alicuota DECIMAL(5,2) NULL, fecha DATE NULL, moneda VARCHAR(5) NULL,
  PRIMARY KEY (lista,item), KEY ix_precio_item (item), KEY ix_precio_moneda (moneda),
  CONSTRAINT fk_cat_precio_item FOREIGN KEY (item) REFERENCES mdz3dstore_test.stk_item(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_cat_precio_moneda FOREIGN KEY (moneda) REFERENCES mdz3dstore_test.bas_moneda(id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mdz3dstore_test.stk_existencia (
  item VARCHAR(20) NOT NULL DEFAULT '', deposito VARCHAR(20) NOT NULL DEFAULT '',
  cantidad DECIMAL(14,4) NULL DEFAULT 0, produccion DECIMAL(14,4) NULL DEFAULT 0,
  comprometido DECIMAL(14,4) NULL DEFAULT 0, ubicacion VARCHAR(20) NULL,
  PRIMARY KEY (item,deposito), KEY ix_existencia_deposito (deposito),
  CONSTRAINT fk_cat_exist_item FOREIGN KEY (item) REFERENCES mdz3dstore_test.stk_item(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_cat_exist_deposito FOREIGN KEY (deposito) REFERENCES mdz3dstore_test.stk_deposito(id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mdz3dstore_test.stk_atributo (
  id VARCHAR(10) NOT NULL DEFAULT '' PRIMARY KEY, nombre VARCHAR(30) NULL, clase VARCHAR(20) NULL,
  grupo_atributo VARCHAR(50) NULL, subgrupo_atributo VARCHAR(50) NULL,
  grupo VARCHAR(50) NULL, subgrupo VARCHAR(50) NULL, color VARCHAR(11) NULL, orden INT NULL,
  KEY ix_atributo_clase (clase)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mdz3dstore_test.stk_atributo_arbol (
  id VARCHAR(20) NOT NULL DEFAULT '' PRIMARY KEY, nombre VARCHAR(50) NULL, splitc CHAR(1) NULL,
  splitv CHAR(1) NULL, color VARCHAR(11) NULL, orden INT NULL, visible BIT(1) NULL DEFAULT b'1'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- El ORM declara indices, no FKs en estos campos. Validar relaciones explicitamente.
CREATE TABLE mdz3dstore_test.stk_atributo_nodo (
  arbol VARCHAR(20) NOT NULL DEFAULT '', camino VARCHAR(64) NOT NULL DEFAULT '',
  atributo VARCHAR(10) NULL, atributo_padre VARCHAR(10) NULL,
  PRIMARY KEY (arbol,camino), KEY ix_nodo_atributo (atributo), KEY ix_nodo_padre (atributo_padre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mdz3dstore_test.stk_atributo_color_hex (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, atributo_id VARCHAR(10) NOT NULL,
  hex VARCHAR(11) NOT NULL, orden INT NOT NULL,
  UNIQUE KEY uq_cat_hex_orden (atributo_id, orden),
  UNIQUE KEY uq_cat_hex_valor (atributo_id, hex),
  CONSTRAINT fk_cat_hex_atributo FOREIGN KEY (atributo_id) REFERENCES mdz3dstore_test.stk_atributo(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE we_tech_back_test.color_groups (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL UNIQUE,
  hex VARCHAR(7) NULL, sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE we_tech_back_test.colors (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, stk_atributo_id VARCHAR(10) NULL UNIQUE,
  name VARCHAR(100) NULL, hex VARCHAR(7) NULL, color_group_id INT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1, franja_horizontal TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_cat_color_group FOREIGN KEY (color_group_id) REFERENCES we_tech_back_test.color_groups(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
