-- PASO 04 — Base NG MINIMA de laboratorio dentro de la MISMA instancia descartable
-- (MySQL80Pruebas, 127.0.0.1:3309). NO EJECUTADO. Requiere autorizacion explicita.
-- Reemplaza el uso de la copia NG en 3308: 3306/3308 no se usan ni se leen.
--
-- V3 solo lee 5 tablas NG (relevado en codigo, ver doc §3.3):
--   bas_moneda          cotizacion DOL (si algun precio WG esta en DOL)
--   stk_atributo        Marca/Material (filamentos x5 por transferencia; sombra)
--   stk_atributo_nodo   idem
--   stk_item            item de envio ENV-*-GM-DELIVERY (solo si hay envio)
--   stk_precio          precio de ese item
-- El arranque solo ejecuta SELECT version(). Catalogo, precio, stock e IVA de
-- la cotizacion vienen de WG, no de NG.
--
-- Carga: el dueño del ERP entrega un volcado SOLO de esas 5 tablas, generado
-- fuera de este equipo (nunca desde 3306/3308). Ver doc §2.5 para el comando.

SET @ng_ok = COALESCE(
      @@server_uuid = '72f151a5-fe38-11f1-832f-1c697a4eef59'
  AND @@hostname = 'WETECH-TER-ADMIN'
  AND @@port = 3309
  AND SUBSTRING_INDEX(VERSION(), '-', 1) = '8.0.46'
  AND NOT EXISTS (SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = 'wetech_nac_lab'),
  0);
SET @ng_guard = IF(@ng_ok, 'SELECT 1 AS destino_ng_lab_verificado',
  'SELECT * FROM information_schema.ABORTAR_DESTINO_NO_ES_PRUEBAS_3309_O_BASE_YA_EXISTE');
PREPARE ng_guard FROM @ng_guard; EXECUTE ng_guard; DEALLOCATE PREPARE ng_guard;

CREATE DATABASE wetech_nac_lab CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;

SELECT 'creada: cargar el volcado de las 5 tablas y luego correr 11' AS siguiente_paso;

-- Reversion (solo esta base, no toca we_tech_back_pruebas_191):
--   DROP USER IF EXISTS 'wg_ensayo_ng_ro'@'localhost';
--   DROP DATABASE wetech_nac_lab;
