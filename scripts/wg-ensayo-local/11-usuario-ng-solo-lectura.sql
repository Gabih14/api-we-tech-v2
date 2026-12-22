-- PASO 11 — Usuario SOLO LECTURA sobre la base NG minima de laboratorio
-- (wetech_nac_lab en 127.0.0.1:3309, creada por 04). NO EJECUTADO.
-- Nunca sobre 3306 (Nacional Sistema), 3308 ni 192.168.10.7.
-- __CLAVE__ se reemplaza en memoria al canalizarlo (doc §2.4).
-- Permiso por TABLA (no por base): si mañana aparece otra tabla, no se lee.

SET @g = IF(COALESCE(
      @@server_uuid = '72f151a5-fe38-11f1-832f-1c697a4eef59'
  AND @@hostname = 'WETECH-TER-ADMIN'
  AND @@port = 3309
  -- Exactamente las 5 tablas esperadas, sin vistas, triggers ni rutinas.
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'wetech_nac_lab'
        AND TABLE_TYPE = 'BASE TABLE'
        AND TABLE_NAME IN ('bas_moneda','stk_atributo','stk_atributo_nodo','stk_item','stk_precio')) = 5
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'wetech_nac_lab') = 5
  AND NOT EXISTS (SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = 'wetech_nac_lab')
  AND NOT EXISTS (SELECT 1 FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = 'wetech_nac_lab')
  AND NOT EXISTS (SELECT 1 FROM information_schema.EVENTS WHERE EVENT_SCHEMA = 'wetech_nac_lab')
  AND NOT EXISTS (SELECT 1 FROM mysql.user WHERE user = 'wg_ensayo_ng_ro'), 0),
  'SELECT 1 AS destino_verificado', 'SELECT * FROM information_schema.ABORTAR_DESTINO_O_CONTENIDO_NG_LAB');
PREPARE g FROM @g; EXECUTE g; DEALLOCATE PREPARE g;

CREATE USER 'wg_ensayo_ng_ro'@'localhost' IDENTIFIED BY '__CLAVE__'
  PASSWORD EXPIRE NEVER FAILED_LOGIN_ATTEMPTS 5 PASSWORD_LOCK_TIME 1;
GRANT SELECT ON wetech_nac_lab.bas_moneda        TO 'wg_ensayo_ng_ro'@'localhost';
GRANT SELECT ON wetech_nac_lab.stk_atributo      TO 'wg_ensayo_ng_ro'@'localhost';
GRANT SELECT ON wetech_nac_lab.stk_atributo_nodo TO 'wg_ensayo_ng_ro'@'localhost';
GRANT SELECT ON wetech_nac_lab.stk_item          TO 'wg_ensayo_ng_ro'@'localhost';
GRANT SELECT ON wetech_nac_lab.stk_precio        TO 'wg_ensayo_ng_ro'@'localhost';
SHOW GRANTS FOR 'wg_ensayo_ng_ro'@'localhost';

-- Cierre (no ahora): DROP USER 'wg_ensayo_ng_ro'@'localhost';
