// SOLO motores descartables creados por este proceso. No acepta host, puerto ni URL.
// WG_TEST_MYSQL_HOME apunta al directorio de un binario MySQL 8.0.46 independiente.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn,spawnSync}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {fixture,insertSql}=require('./fixtures.cjs');
const safety=require('../wg-catalogo-prueba/safety.cjs');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const suffix=process.platform==='win32'?'.exe':'';
async function disposable(home,version,{failReadiness=false}={}) {
  assert(home,'Falta WG_TEST_MYSQL_HOME; no se permite usar un servidor existente');
  const daemon=path.join(home,'bin','mysqld'+suffix),client=path.join(home,'bin','mysql'+suffix);
  const ver=spawnSync(daemon,['--no-defaults','--version'],{encoding:'utf8',windowsHide:true});
  assert.equal(ver.status,0);assert(ver.stdout.includes('Ver '+version+' '),'Version de binario inesperada');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'wg-catalogo-mysql-'));
  const datadir=path.join(root,'data');
  const initialized=spawnSync(daemon,['--no-defaults','--initialize-insecure','--basedir='+home,'--datadir='+datadir],
    {encoding:'utf8',windowsHide:true,timeout:90000});
  assert.equal(initialized.status,0,'Fallo inicializacion descartable; revisar log privado en '+root);
  const port=await new Promise((resolve,reject)=>{
    const server=net.createServer();server.once('error',reject);
    server.listen(0,'127.0.0.1',()=>{const chosen=server.address().port;server.close(()=>resolve(chosen));});
  });
  const child=spawn(daemon,['--no-defaults','--basedir='+home,'--datadir='+datadir,
    ...(process.platform==='win32'?['--no-monitor']:[]),'--pid-file='+path.join(root,'server.pid'),
    '--bind-address=127.0.0.1','--port='+port,'--mysqlx=OFF','--server-id=846062',
    '--skip-log-bin','--local-infile=OFF','--secure-file-priv=NULL','--log-error='+path.join(root,'server.log')],
    {stdio:'ignore',windowsHide:true});
  let spawnError;child.on('error',error=>{spawnError=error;});
  async function waitStopped() {
    if(child.exitCode!==null||child.signalCode!==null)return;
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Motor temporal no detenido: '+root)),10000);
      child.once('exit',()=>{clearTimeout(timer);resolve();});
    });
  }
  function sql(input,{database,user='root',init='',password}={}) {
    // Puerto elegido para ESTE hijo, host fijo loopback, sin defaults ni credenciales externas.
    assert(child.exitCode===null&&!spawnError,'El motor hijo no esta activo');
    const profile=password?path.join(root,'client-'+randomBytes(8).toString('hex')+'.cnf'):null;
    if(profile)fs.writeFileSync(profile,'[client]\npassword='+password+'\n',{mode:0o600,flag:'wx'});
    try{return spawnSync(client,[profile?'--defaults-file='+profile:'--no-defaults','--protocol=TCP','--host=127.0.0.1','--port='+port,
      '--user='+user,'--ssl-mode=REQUIRED','--batch','--raw','--skip-column-names','--skip-reconnect',
      '--skip-force','--default-character-set=utf8mb4',
      ...(database?['--database='+database]:[]),...(init?['--init-command='+init]:[])],
    {input,encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:8*1024*1024,
      env:{...process.env,MYSQL_TEST_LOGIN_FILE:path.join(root,'login-file-inexistente')}});
    }finally{if(profile)fs.unlinkSync(profile);}
  }
  const deadline=Date.now()+(failReadiness?500:45000);let ready=false;
  while(Date.now()<deadline) {
    if(spawnError||child.exitCode!==null) break;
    if(!failReadiness&&sql('SELECT 1;').status===0){ready=true;break;}
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  if(!ready){child.kill();await waitStopped();assert.fail('No inicio motor descartable; hijo detenido; ver '+root);}
  // Sin monitor Windows: PID creado debe ser el motor real, no su supervisor.
  assert.equal(Number(fs.readFileSync(path.join(root,'server.pid'),'utf8').trim()),child.pid);
  const identity=sql('SELECT @@server_uuid,@@hostname,VERSION();').stdout.trim().split('\t');
  assert.equal(identity[2],version);
  const init=`SET @wg_catalogo_expected_uuid='${identity[0]}', @wg_catalogo_expected_hostname='${identity[1]}'`;
  const checkIdentity=()=>assert.equal(sql('SELECT @@server_uuid;').stdout.trim(),identity[0]);
  function exec(input,options={}) {
    const result=sql(input,options);assert.equal(result.status,0,'SQL de prueba fallo: '+result.stderr);return result.stdout;
  }
  const reset=()=>{checkIdentity();exec('DROP DATABASE IF EXISTS mdz3dstore_test; DROP DATABASE IF EXISTS we_tech_back_test; CREATE DATABASE mdz3dstore_test; CREATE DATABASE we_tech_back_test;');};
  const run=(name,options={})=>sql(read(name),{database:'mdz3dstore_test',init,...options});
  const tables=()=>Number(exec("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test');").trim());
  const stop=async()=>{
    if(child.exitCode===null&&child.signalCode===null){
      const shutdown=sql('SHUTDOWN;');if(shutdown.status!==0)child.kill();await waitStopped();
    }
    assert(child.exitCode!==null||child.signalCode!==null,'Motor descartable no detenido');
    // Datos ficticios y logs retenidos en TEMP para inspeccion; no hay borrado recursivo.
  };
  return{sql,exec,reset,run,tables,init,root,stop,identity};
}
test('MySQL 8.0.46 descartable: preparacion de datos, guards y permisos',async t=>{
  const db=await disposable(process.env.WG_TEST_MYSQL_HOME,'8.0.46');
  try {
    await t.test('DDL crea exactamente 12 estructuras InnoDB',()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);assert.equal(db.tables(),12);
      assert.equal(db.run('00_guard.sql').status,0);
      assert.equal(db.exec("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='mdz3dstore_test' AND TABLE_NAME='stk_item' AND INDEX_NAME='PRIMARY';").trim(),'id');
      assert.equal(db.exec("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='mdz3dstore_test' AND TABLE_NAME='stk_item' AND COLUMN_NAME='orden';").trim(),'0');
      assert.equal(db.exec("SELECT DATA_TYPE,COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='mdz3dstore_test' AND TABLE_NAME='stk_deposito' AND COLUMN_NAME='lote_existencia';").trim(),'tinyint\t0');
      db.exec("INSERT INTO mdz3dstore_test.stk_item(id) VALUES('DEFAULTS');");
      assert.equal(db.exec("SELECT CAST(visible AS UNSIGNED),is_padre FROM mdz3dstore_test.stk_item WHERE id='DEFAULTS';").trim(),'1\t0');
      db.exec("DELETE FROM mdz3dstore_test.stk_item WHERE id='DEFAULTS';");
    });
    for(const [name,options] of [
      ['base incorrecta',{database:'mysql'}],
      ['UUID incorrecto',{init:db.init.replace(db.identity[0],'00000000-0000-0000-0000-000000000001')}],
      ['servidor equivocado',{init:db.init.replace(db.identity[1],'otro-servidor')}],
      ['identidad ausente',{init:''}],
    ]) await t.test('DDL rechaza '+name,()=>{
      db.reset();assert.notEqual(db.run('10_schema.sql',options).status,0);assert.equal(db.tables(),0);
    });
    for(const [name,options] of [
      ['schema incorrecto',{database:'mysql'}],
      ['UUID incorrecto',{init:db.init.replace(db.identity[0],'00000000-0000-0000-0000-000000000001')}],
      ['hostname incorrecto',{init:db.init.replace(db.identity[1],'otro-servidor')}],
    ]) await t.test('guards de carga, validacion y GRANT rechazan '+name,()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
      for(const file of ['00_guard.sql','30_validate.sql','40_select_grants.sql'])assert.notEqual(db.run(file,options).status,0,file);
    });
    await t.test('rechaza esquema productivo ficticio presente en el servidor descartable',()=>{
      db.reset();db.exec('CREATE DATABASE mdz3dstore;');
      assert.notEqual(db.run('10_schema.sql').status,0);assert.equal(db.tables(),0);
      db.exec('DROP DATABASE mdz3dstore;');
    });
    await t.test('DDL parcial persiste y reejecucion aborta sin limpiar',()=>{
      db.reset();const broken=read('10_schema.sql').replace('CREATE TABLE mdz3dstore_test.bas_moneda','CREATE TABLE mdz3dstore_test.invalido.bad');
      assert.notEqual(db.sql(broken,{database:'mdz3dstore_test',init:db.init}).status,0);
      assert.equal(db.tables(),1);assert.notEqual(db.run('10_schema.sql').status,0);assert.equal(db.tables(),1);
    });
    const f=fixture();
    await t.test('exportacion SELECT real del motor con origen enteramente ficticio',()=>{
      db.reset();db.exec('CREATE DATABASE mdz3dstore; CREATE DATABASE we_tech_back;');
      const ddl=read('10_schema.sql');
      // Esquema ficticio con charset REAL del origen NG, sin ejecutar el dump real.
      db.exec(ddl.slice(ddl.indexOf('CREATE TABLE')).replaceAll('mdz3dstore_test','mdz3dstore').replaceAll('we_tech_back_test','we_tech_back')
        .replaceAll('DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci','DEFAULT CHARSET=latin1 COLLATE=latin1_swedish_ci'));
      f.data.stk_item[1][1]='Árbol: áéíóú ñ Ñ ü Ü €';
      db.exec(insertSql(f.data));
      assert.equal(db.exec("SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='mdz3dstore' AND TABLE_NAME='stk_item' AND COLUMN_NAME='descripcion';").trim(),'latin1');
      db.exec("INSERT INTO mdz3dstore.stk_item(id,descripcion) VALUES('NO-EXPORTAR','Articulo comercial fuera de cohorte');");
      f.p.sourceIdentities.erp.hostname=db.identity[1];f.p.sourceIdentities.back.hostname=db.identity[1];f.save();
      assert.equal(f.run('prepare').status,0);
      // Cuenta de fuente SELECT-only; exportacion simulada no usa root.
      db.exec("CREATE USER 'fictional_export'@'localhost'; GRANT SELECT ON mdz3dstore.* TO 'fictional_export'@'localhost'; GRANT SELECT ON `we\\_tech\\_back`.* TO 'fictional_export'@'localhost';");
      for(const [role,schema] of [['erp','mdz3dstore'],['back','we_tech_back']]) {
        const sql=fs.readFileSync(path.join(f.out,'export-'+role+'.sql'),'utf8');
        const result=db.sql(sql,{database:schema,user:'fictional_export'});
        assert.equal(result.status,0,result.stderr);assert.doesNotMatch(result.stdout,/NO-EXPORTAR/);
        fs.writeFileSync(f[role],result.stdout);
      }
      // Guard de fuente falla ante identidad equivocada y no emite filas comerciales.
      const wrong=fs.readFileSync(path.join(f.out,'export-erp.sql'),'utf8').replace(`@@server_id=846062`,'@@server_id=7');
      const result=db.sql(wrong,{database:'mdz3dstore',user:'fictional_export'});
      assert.notEqual(result.status,0);assert.doesNotMatch(result.stdout,/stk_item/);
      // Eliminar SOLAMENTE fuentes ficticias de este hijo antes del guard de destino.
      db.exec('DROP DATABASE mdz3dstore; DROP DATABASE we_tech_back;');
      // prepare ya usa out; compilar en otra carpeta nueva.
      f.out=path.join(f.root,'compiled');
      f.approve();
      const resultCompile=spawnSync(process.execPath,[path.join(__dirname,'pack.cjs'),'compile',f.policy,f.erp,f.back,f.approval,f.out],{encoding:'utf8',windowsHide:true});
      assert.equal(resultCompile.status,0,resultCompile.stderr);
    });
    const dataSql=()=>fs.readFileSync(path.join(f.out,'20_data.approved.sql'),'utf8');
    await t.test('carga valida y conserva SKU, herencia, BIT, NULL, vacio, acentos e imagen',()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
      const result=db.sql(dataSql(),{database:'mdz3dstore_test',init:db.init});assert.equal(result.status,0,result.stderr);
      assert.equal(db.exec('SELECT COUNT(*) FROM mdz3dstore_test.stk_item;').trim(),'3');
      assert.equal(db.exec("SELECT descripcion FROM mdz3dstore_test.stk_item WHERE id='PARENT';").trim(),'Genérico ficticio');
      assert.equal(db.exec("SELECT descripcion FROM mdz3dstore_test.stk_item WHERE id='TEST-RED';").trim(),'Árbol: áéíóú ñ Ñ ü Ü €');
      assert.equal(db.exec("SELECT id_padre,CAST(visible AS UNSIGNED),is_padre,subgrupo IS NULL FROM mdz3dstore_test.stk_item WHERE id='TEST-RED';").trim(),'PARENT\t1\t0\t1');
      assert.equal(db.exec("SELECT LENGTH(subgrupo),CONVERT(foto USING utf8mb4) FROM mdz3dstore_test.stk_item WHERE id='TEST-RED';").trim(),'NULL\thttps://images.example.invalid/test-red.png');
      assert.equal(db.exec("SELECT LENGTH(subgrupo) FROM mdz3dstore_test.stk_item WHERE id='TEST-BLUE';").trim(),'0');
      assert.equal(db.exec("SELECT a.nombre FROM mdz3dstore_test.stk_atributo_nodo n JOIN mdz3dstore_test.stk_atributo a ON a.id=n.atributo WHERE n.arbol='PARENT' AND a.clase='Peso Neto';").trim(),'1 kg');
      assert.equal(db.exec('SELECT COUNT(*) FROM mdz3dstore_test.stk_atributo_color_hex;').trim(),'3');
      assert.equal(db.exec('SELECT COUNT(*) FROM we_tech_back_test.colors c JOIN we_tech_back_test.color_groups g ON g.id=c.color_group_id;').trim(),'2');
      assert.equal(db.exec("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA IN ('mdz3dstore_test','we_tech_back_test') AND TABLE_NAME IN ('clientes','pedido','pago','usuario','sesiones','erp_outbox');").trim(),'0');
      const validated=db.run('30_validate.sql');assert.equal(validated.status,0,validated.stderr);
      for(const label of ['padres_huerfanos','familias_huerfanas','arbol_sin_item','atributo_huerfano','atributo_padre_huerfano','puente_color_huerfano','grupo_color_huerfano','notas_no_minimizadas','precios_ng_no_vacios','stock_ng_no_vacio','hex_orden_duplicado','hex_valor_duplicado'])
        assert(validated.stdout.includes(label+'\t0'),'Control fallido: '+label);
    });
    await t.test('segunda carga y tablas con filas rechazan sin duplicar ni borrar',()=>{
      const result=db.sql(dataSql(),{database:'mdz3dstore_test',init:db.init});assert.notEqual(result.status,0);
      assert.equal(db.exec('SELECT COUNT(*) FROM mdz3dstore_test.stk_item;').trim(),'3');
    });
    await t.test('fallo SQL a mitad de carga revierte AMBAS bases',()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
      const broken=dataSql().replace('COMMIT;',"INSERT INTO mdz3dstore_test.no_existe VALUES(1);\nCOMMIT;");
      assert.notEqual(db.sql(broken,{database:'mdz3dstore_test',init:db.init}).status,0);
      for(const table of ['mdz3dstore_test.stk_item','mdz3dstore_test.stk_familia','we_tech_back_test.colors'])
        assert.equal(db.exec(`SELECT COUNT(*) FROM ${table};`).trim(),'0');
    });
    await t.test('SQL truncado sin COMMIT revierte datos de las dos bases',()=>{
      const truncated=dataSql().slice(0,dataSql().lastIndexOf('COMMIT;'));
      assert.equal(db.sql(truncated,{database:'mdz3dstore_test',init:db.init}).status,0);
      for(const table of ['mdz3dstore_test.stk_item','we_tech_back_test.colors'])
        assert.equal(db.exec(`SELECT COUNT(*) FROM ${table};`).trim(),'0');
    });
    await t.test('duplicado por collation aborta transaccion completa',()=>{
      const broken=dataSql().replace('COMMIT;',"INSERT INTO mdz3dstore_test.stk_familia(id) VALUES('fil');\nCOMMIT;");
      assert.notEqual(db.sql(broken,{database:'mdz3dstore_test',init:db.init}).status,0);
      assert.equal(db.exec('SELECT COUNT(*) FROM mdz3dstore_test.stk_familia;').trim(),'0');
    });
    await t.test('latin1 completo conserva bytes al convertir a UTF8 y volver, sin warnings',()=>{
      const allBytes=Buffer.from(Array.from({length:256},(_,i)=>i)).toString('hex');
      const result=db.exec(`SELECT HEX(CONVERT(CONVERT(_latin1 X'${allBytes}' USING utf8mb4) USING latin1)); SHOW WARNINGS;`).trim();
      assert.equal(result,allBytes.toUpperCase());
    });
    await t.test('collation latin1 permite dos claves que Unicode une: carga rechazada y rollback',()=>{
      assert.equal(db.exec("SELECT (_latin1 X'DF' COLLATE latin1_swedish_ci = _latin1 'ss'), (CONVERT(_latin1 X'DF' USING utf8mb4) COLLATE utf8mb4_unicode_ci = _utf8mb4 'ss');").trim(),'0\t1');
      const g=fixture();g.data.stk_familia.push(['ß','Familia ficticia A'],['ss','Familia ficticia B']);
      g.data.stk_item[1][4]='ß';g.data.stk_item[2][4]='ss';g.save();g.approve();
      const compiled=g.run();assert.equal(compiled.status,0,compiled.stderr);
      const result=db.sql(fs.readFileSync(path.join(g.out,'20_data.approved.sql'),'utf8'),{database:'mdz3dstore_test',init:db.init});
      assert.notEqual(result.status,0);assert.match(result.stderr,/1062/);
      assert.equal(db.exec('SELECT COUNT(*) FROM mdz3dstore_test.stk_familia;').trim(),'0');
    });
    for(const [name,values] of [
      ['atributo y orden',"(99,'RED','#123456',0)"],
      ['atributo y hex',"(99,'RED','#FF0000',9)"],
      ['hex con mayusculas equivalentes',"(99,'BLUE','#ffffff',9)"],
      ['hex con espacio final',"(99,'RED','#FF0000 ',9)"],
    ]) await t.test('UNIQUE '+name+' real y rollback de ambas bases',()=>{
      const broken=dataSql().replace('COMMIT;',`INSERT INTO mdz3dstore_test.stk_atributo_color_hex(id,atributo_id,hex,orden) VALUES ${values};\nCOMMIT;`);
      const result=db.sql(broken,{database:'mdz3dstore_test',init:db.init});assert.notEqual(result.status,0);assert.match(result.stderr,/1062/);
      for(const table of ['mdz3dstore_test.stk_item','mdz3dstore_test.stk_atributo_color_hex','we_tech_back_test.colors'])
        assert.equal(db.exec(`SELECT COUNT(*) FROM ${table};`).trim(),'0');
    });
    await t.test('multihex permite orden y hex repetidos bajo distinto atributo',()=>{
      const valid=dataSql().replace('COMMIT;',"INSERT INTO mdz3dstore_test.stk_atributo_color_hex(id,atributo_id,hex,orden) VALUES(99,'RED','#FFFFFF',1);\nCOMMIT;");
      const result=db.sql(valid,{database:'mdz3dstore_test',init:db.init});assert.equal(result.status,0,result.stderr);
      assert.equal(db.exec('SELECT COUNT(*) FROM mdz3dstore_test.stk_atributo_color_hex;').trim(),'4');
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
    });
    for(const [name,ddl] of [
      ['orden','ALTER TABLE mdz3dstore_test.stk_atributo_color_hex DROP INDEX uq_cat_hex_orden;'],
      ['hex','ALTER TABLE mdz3dstore_test.stk_atributo_color_hex DROP INDEX uq_cat_hex_valor;'],
      ['prefijo parcial','ALTER TABLE mdz3dstore_test.stk_atributo_color_hex DROP INDEX uq_cat_hex_valor, ADD UNIQUE KEY uq_cat_hex_valor(atributo_id,hex(6));'],
      ['indice no unico','ALTER TABLE mdz3dstore_test.stk_atributo_color_hex DROP INDEX uq_cat_hex_valor, ADD KEY uq_cat_hex_valor(atributo_id,hex);'],
      ['PK item','ALTER TABLE mdz3dstore_test.stk_precio DROP FOREIGN KEY fk_cat_precio_item; ALTER TABLE mdz3dstore_test.stk_existencia DROP FOREIGN KEY fk_cat_exist_item; ALTER TABLE mdz3dstore_test.stk_item ADD KEY backup_id(id), DROP PRIMARY KEY;'],
    ]) await t.test('guard rechaza perdida de restriccion: '+name,()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);db.exec(ddl);
      assert.notEqual(db.run('00_guard.sql').status,0);
      const result=db.sql(dataSql(),{database:'mdz3dstore_test',init:db.init});assert.notEqual(result.status,0);
      assert.equal(db.exec('SELECT COUNT(*) FROM mdz3dstore_test.stk_item;').trim(),'0');
    });
    await t.test('validacion detecta duplicados aun si se retiraron ambos UNIQUE',()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
      db.exec("ALTER TABLE mdz3dstore_test.stk_atributo_color_hex DROP INDEX uq_cat_hex_valor; ALTER TABLE mdz3dstore_test.stk_atributo_color_hex ADD KEY temp_atributo(atributo_id), DROP INDEX uq_cat_hex_orden;");
      db.exec("INSERT INTO mdz3dstore_test.stk_atributo(id,clase) VALUES('RED','Colores'); INSERT INTO mdz3dstore_test.stk_atributo_color_hex(id,atributo_id,hex,orden) VALUES(1,'RED','#FFFFFF',0),(2,'RED','#ffffff',0);");
      const result=db.run('30_validate.sql');assert.equal(result.status,0,result.stderr);
      assert(result.stdout.includes('hex_orden_duplicado\t1'));assert(result.stdout.includes('hex_valor_duplicado\t1'));
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
    });
    await t.test('FK real impide datos huerfanos',()=>{
      const result=db.sql("INSERT INTO mdz3dstore_test.stk_item(id,familia) VALUES('HUERFANO','NO-EXISTE');");assert.notEqual(result.status,0);
    });
    await t.test('fila preexistente solamente en back bloquea toda la carga',()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
      db.exec("INSERT INTO we_tech_back_test.color_groups(id,name) VALUES(77,'Previo ficticio');");
      assert.notEqual(db.sql(dataSql(),{database:'mdz3dstore_test',init:db.init}).status,0);
      assert.equal(db.exec('SELECT COUNT(*) FROM mdz3dstore_test.stk_item;').trim(),'0');
      assert.equal(db.exec('SELECT COUNT(*) FROM we_tech_back_test.color_groups;').trim(),'1');
    });
    for(const [name,ddl] of [
      ['trigger',"CREATE TRIGGER mdz3dstore_test.no_trigger BEFORE INSERT ON mdz3dstore_test.stk_familia FOR EACH ROW SET NEW.orden=1;"],
      ['tabla extra','CREATE TABLE mdz3dstore_test.erp_outbox(id INT);'],
      ['motor no transaccional','ALTER TABLE mdz3dstore_test.stk_atributo_nodo ENGINE=MyISAM;'],
      ['vista en lugar de tabla','DROP TABLE mdz3dstore_test.stk_atributo_arbol; CREATE VIEW mdz3dstore_test.stk_atributo_arbol AS SELECT 1 AS id;'],
      ['rutina','CREATE PROCEDURE mdz3dstore_test.no_routine() SELECT 1;'],
      ['evento futuro','CREATE EVENT mdz3dstore_test.no_event ON SCHEDULE AT CURRENT_TIMESTAMP + INTERVAL 1 DAY DO SELECT 1;'],
    ]) await t.test('guard rechaza '+name,()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);db.exec(ddl);assert.notEqual(db.run('00_guard.sql').status,0);
    });
    await t.test('guard rechaza FK entre schemas',()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
      db.exec('ALTER TABLE we_tech_back_test.colors ADD CONSTRAINT cross_schema FOREIGN KEY(stk_atributo_id) REFERENCES mdz3dstore_test.stk_atributo(id);');
      try{assert.notEqual(db.run('00_guard.sql').status,0);}
      finally{db.exec('ALTER TABLE we_tech_back_test.colors DROP FOREIGN KEY cross_schema;');}
    });
    await t.test('GRANT SELECT escapado funciona y pasa preflight; DML y otros schemas denegados',()=>{
      db.reset();assert.equal(db.run('10_schema.sql').status,0);
      // Passwords aleatorias locales por stdin, nunca en argv o logs.
      const passwords={wg_catalogo_erp_ro:randomBytes(24).toString('hex'),wg_catalogo_back_ro:randomBytes(24).toString('hex')};
      db.exec(`CREATE USER 'wg_catalogo_erp_ro'@'127.0.0.1' IDENTIFIED BY '${passwords.wg_catalogo_erp_ro}'; CREATE USER 'wg_catalogo_back_ro'@'127.0.0.1' IDENTIFIED BY '${passwords.wg_catalogo_back_ro}';`);
      db.exec("GRANT UPDATE ON mdz3dstore_test.stk_item TO 'wg_catalogo_erp_ro'@'127.0.0.1';");
      assert.notEqual(db.run('40_select_grants.sql',{init:db.init+", @wg_catalogo_reader_host='127.0.0.1'"}).status,0);
      db.exec("REVOKE UPDATE ON mdz3dstore_test.stk_item FROM 'wg_catalogo_erp_ro'@'127.0.0.1';");
      const result=db.run('40_select_grants.sql',{init:db.init+", @wg_catalogo_reader_host='127.0.0.1'"});
      assert.equal(result.status,0,result.stderr);
      for(const [account,database] of [['wg_catalogo_erp_ro','mdz3dstore_test'],['wg_catalogo_back_ro','we_tech_back_test']]) {
        const grants=db.exec(`SHOW GRANTS FOR '${account}'@'127.0.0.1';`).trim().split('\n');
        safety.assertGrants(grants.map(grant=>({grant})),database);
        assert(grants.some(g=>g.includes('\\_')));assert(grants.every(g=>/^GRANT (USAGE|SELECT) ON /.test(g)));
        const options={user:account,password:passwords[account],database};
        const table=database==='mdz3dstore_test'?'stk_item':'colors';
        const selected=db.sql(`SELECT COUNT(*) FROM ${table};`,options);assert.equal(selected.status,0,selected.stderr);
        for(const sql of [`INSERT INTO ${table}(id) VALUES(99);`,`UPDATE ${table} SET id=id;`,
          `DELETE FROM ${table};`,'CREATE TABLE denegada(id INT);','SELECT User FROM mysql.user;']) {
          const denied=db.sql(sql,options);assert.notEqual(denied.status,0);
          assert.match(denied.stderr,/denied/i,'Denegacion real por privilegios, no por SQL invalido');
        }
        const other=database==='mdz3dstore_test'?'we_tech_back_test.colors':'mdz3dstore_test.stk_item';
        assert.notEqual(db.sql(`SELECT COUNT(*) FROM ${other};`,options).status,0);
      }
      db.exec('CREATE DATABASE mdz3dstoreXtest; CREATE TABLE mdz3dstoreXtest.stk_item(id INT);');
      assert.notEqual(db.sql('SELECT * FROM mdz3dstoreXtest.stk_item;',{user:'wg_catalogo_erp_ro',password:passwords.wg_catalogo_erp_ro}).status,0);
      db.exec('DROP DATABASE mdz3dstoreXtest;');
      assert.notEqual(db.run('40_select_grants.sql',{init:db.init+", @wg_catalogo_reader_host='%'"}).status,0);
      assert.notEqual(db.run('40_select_grants.sql',{init:db.init+", @wg_catalogo_reader_host='127.0.0.1'"}).status,0,'No reusar cuenta con privilegios');
    });
  } finally {await db.stop();}
});
test('fallo de readiness apaga y espera al motor real, sin supervisor Windows',async()=>{
  await assert.rejects(disposable(process.env.WG_TEST_MYSQL_HOME,'8.0.46',{failReadiness:true}),/hijo detenido/);
});
test('guard real rechaza MySQL 8.0.43 incompatible antes del DDL',async()=>{
  const db=await disposable(process.env.WG_TEST_MYSQL_OLD_HOME,'8.0.43');
  try {db.reset();assert.notEqual(db.run('10_schema.sql').status,0);assert.equal(db.tables(),0);
    const ddl=read('10_schema.sql');db.exec(ddl.slice(ddl.indexOf('CREATE TABLE')));
    for(const file of ['00_guard.sql','30_validate.sql','40_select_grants.sql'])assert.notEqual(db.run(file).status,0,file);
  }
  finally{await db.stop();}
});
