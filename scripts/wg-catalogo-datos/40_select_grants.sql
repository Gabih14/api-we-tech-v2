-- Probado en motor descartable. NO CREA CUENTAS NI CONTIENE PASSWORDS.
-- DBA debe crear previamente cuentas NUEVAS sin privilegios por un canal seguro.
SET @wg_catalogo_destino_ok=COALESCE(DATABASE()='mdz3dstore_test'
  AND LOWER(@@server_uuid)=LOWER(@wg_catalogo_expected_uuid)
  AND @@hostname=@wg_catalogo_expected_hostname
  AND SUBSTRING_INDEX(VERSION(),'-',1)='8.0.46'
  AND (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('mdz3dstore','we_tech_back'))=0
  AND @wg_catalogo_expected_uuid REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  AND @wg_catalogo_reader_host REGEXP '^[0-9./]+$'
  AND @wg_catalogo_reader_host NOT IN ('%','0.0.0.0/0','0.0.0.0/0.0.0.0')
  AND (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('mdz3dstore_test','we_tech_back_test'))=2,0);
SET @wg_catalogo_guard_sql=IF(@wg_catalogo_destino_ok,'SELECT 1 AS destino_prueba_verificado',
  'SELECT * FROM information_schema.WG_ABORT_DESTINO_NO_AUTORIZADO');
PREPARE wg_catalogo_guard FROM @wg_catalogo_guard_sql;
EXECUTE wg_catalogo_guard;
DEALLOCATE PREPARE wg_catalogo_guard;

SET @wg_grantee_erp=CONCAT(QUOTE('wg_catalogo_erp_ro'),'@',QUOTE(@wg_catalogo_reader_host));
SET @wg_grantee_back=CONCAT(QUOTE('wg_catalogo_back_ro'),'@',QUOTE(@wg_catalogo_reader_host));
SET @wg_catalogo_users_ok=COALESCE(
  @@mandatory_roles=''
  AND @@partial_revokes=0
  AND (SELECT COUNT(*) FROM mysql.user WHERE User IN ('wg_catalogo_erp_ro','wg_catalogo_back_ro') AND Host=@wg_catalogo_reader_host)=2
  AND (SELECT COUNT(*) FROM information_schema.USER_PRIVILEGES WHERE GRANTEE IN (@wg_grantee_erp,@wg_grantee_back) AND PRIVILEGE_TYPE<>'USAGE')=0
  AND (SELECT COUNT(*) FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE IN (@wg_grantee_erp,@wg_grantee_back))=0
  AND (SELECT COUNT(*) FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE IN (@wg_grantee_erp,@wg_grantee_back))=0
  AND (SELECT COUNT(*) FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE IN (@wg_grantee_erp,@wg_grantee_back))=0
  AND (SELECT COUNT(*) FROM mysql.role_edges WHERE TO_USER IN ('wg_catalogo_erp_ro','wg_catalogo_back_ro') AND TO_HOST=@wg_catalogo_reader_host)=0
  AND (SELECT COUNT(*) FROM mysql.global_grants WHERE USER IN ('wg_catalogo_erp_ro','wg_catalogo_back_ro') AND HOST=@wg_catalogo_reader_host)=0
  AND (SELECT COUNT(*) FROM mysql.proxies_priv WHERE User IN ('wg_catalogo_erp_ro','wg_catalogo_back_ro') AND Host=@wg_catalogo_reader_host)=0
  AND (SELECT COUNT(*) FROM mysql.procs_priv WHERE User IN ('wg_catalogo_erp_ro','wg_catalogo_back_ro') AND Host=@wg_catalogo_reader_host)=0,0);
SET @wg_catalogo_users_sql=IF(@wg_catalogo_users_ok,'SELECT 1 AS cuentas_nuevas_sin_privilegios',
  'SELECT * FROM information_schema.WG_ABORT_CUENTAS_NO_CONFORMES');
PREPARE wg_catalogo_users_guard FROM @wg_catalogo_users_sql;
EXECUTE wg_catalogo_users_guard;
DEALLOCATE PREPARE wg_catalogo_users_guard;

-- partial_revokes=OFF: escapar _ para evitar comodines en privilegios de schema.
SET @wg_grant_sql=CONCAT('GRANT SELECT ON `',REPLACE('mdz3dstore_test','_',CONCAT(CHAR(92),'_')),'`.* TO ',@wg_grantee_erp);
PREPARE wg_grant FROM @wg_grant_sql;
EXECUTE wg_grant;
DEALLOCATE PREPARE wg_grant;
SET @wg_grant_sql=CONCAT('GRANT SELECT ON `',REPLACE('we_tech_back_test','_',CONCAT(CHAR(92),'_')),'`.* TO ',@wg_grantee_back);
PREPARE wg_grant FROM @wg_grant_sql;
EXECUTE wg_grant;
DEALLOCATE PREPARE wg_grant;
-- GRANT no es transaccional. No reusar ni limpiar cuentas existentes automaticamente.
