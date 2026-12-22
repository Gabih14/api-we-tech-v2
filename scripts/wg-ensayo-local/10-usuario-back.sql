-- PASO 10 — Usuario del backend aislado en la copia descartable (3309). NO EJECUTADO.
-- Despues de 01/02. La contrasena NO se escribe en este archivo: el operador
-- reemplaza __CLAVE__ en memoria al canalizarlo (ver doc §2.4).
-- Minimo para V3 + V4 + pedido local + limite; sin DELETE, DDL, FILE ni globales.

SET @g = IF(DATABASE() = 'we_tech_back_pruebas_191'
  AND @@server_uuid = '72f151a5-fe38-11f1-832f-1c697a4eef59' AND @@port = 3309,
  'SELECT 1 AS destino_verificado', 'SELECT * FROM information_schema.ABORTAR_DESTINO');
PREPARE g FROM @g; EXECUTE g; DEALLOCATE PREPARE g;

-- Solo loopback (el servidor escucha en 127.0.0.1 y resuelve esas conexiones como localhost).
CREATE USER 'wg_ensayo_back'@'localhost' IDENTIFIED BY '__CLAVE__'
  PASSWORD EXPIRE NEVER FAILED_LOGIN_ATTEMPTS 5 PASSWORD_LOCK_TIME 1;

-- Lecturas que hace la aplicacion (catalogo de cupones, descuentos, envio, pedidos).
GRANT SELECT ON we_tech_back_pruebas_191.* TO 'wg_ensayo_back'@'localhost';
-- V4: crear y actualizar intentos (UPDATE tambien habilita SELECT ... FOR UPDATE).
GRANT INSERT, UPDATE ON we_tech_back_pruebas_191.checkout_wg_intento TO 'wg_ensayo_back'@'localhost';
-- Pedido local WG: solo alta. Sin UPDATE: ningun flujo NG puede modificar pedidos.
GRANT INSERT ON we_tech_back_pruebas_191.pedido TO 'wg_ensayo_back'@'localhost';
-- Limite de reserva unica: alta del cupo; sin UPDATE/DELETE, el cupo no se libera.
GRANT INSERT ON we_tech_back_pruebas_191.checkout_wg_reserva_lab TO 'wg_ensayo_back'@'localhost';
-- V3 registra la evaluacion "sombra" de descuentos (si falla, solo se loguea).
GRANT INSERT ON we_tech_back_pruebas_191.discount_shadow_evaluation TO 'wg_ensayo_back'@'localhost';

SHOW GRANTS FOR 'wg_ensayo_back'@'localhost';

-- Cierre (no ahora): DROP USER 'wg_ensayo_back'@'localhost';
