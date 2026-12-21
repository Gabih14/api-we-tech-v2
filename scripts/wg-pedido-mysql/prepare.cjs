'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const C = require('./common.cjs');
async function main() {
  const phase = process.argv[2];
  assert(['inspect', 'prepare'].includes(phase));
  C.autorizar(phase === 'inspect' ? 'INSPECCIONAR_WG_PEDIDO' : 'PREPARAR_WG_PEDIDO');
  const c = C.perfil(true);
  const conn = await require('mysql2/promise').createConnection(C.opciones(c, false));
  const q = async (sql, args) => (await conn.query(sql, args))[0];
  let ds;
  try {
    const identity = await C.identidad(q, c, false);
    const schemas = (await q('SHOW DATABASES')).map(r => r.Database)
      .filter(n => !['mysql', 'sys', 'information_schema', 'performance_schema'].includes(n));
    assert.deepEqual(schemas, [], 'Requiere servidor nuevo sin bases de negocio');
    if (phase === 'inspect') {
      C.evidencia('inspeccion', { ...identity, manifestSha256: c.manifestSha256 });
      console.log(JSON.stringify({ fase: phase, identidadVerificada: true, basesNegocio: 0 }));
      return;
    }
    for (const f of ['app', 'assert']) assert(!fs.existsSync(`/run/private/${f}.json`));
    const inspection = fs.readFileSync('/evidence/inspeccion.json');
    assert.equal(C.sha(inspection), fs.readFileSync('/evidence/inspeccion.json.sha256', 'utf8').split(' ')[0]);
    assert.equal(JSON.parse(inspection).uuid, identity.uuid);
    assert.equal(JSON.parse(inspection).manifestSha256, c.manifestSha256);
    await q('CREATE DATABASE `' + C.DB + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await conn.changeUser({ database: C.DB });
    await q('SET @checkout_expected_uuid=?, @checkout_expected_hostname=?, @v5_expected_uuid=?, @v5_expected_hostname=?',
      [c.uuid, c.hostname, c.uuid, c.hostname]);
    const sql = file => fs.readFileSync(path.join(C.ROOT, 'migrations', file), 'utf8');
    const apply = async file => { for (const s of C.sentencias(sql(file))) await q(s); };
    await apply('20261212_create_checkout_wg_intento.sql');
    // Reutiliza SOLO constructor de metadata. No conecta ni ejecuta el servicio V5.
    const e = require('../v5-financiero-mysql/common.cjs').entidades();
    ds = new e.orm.DataSource({ type: 'mysql', ...C.opciones(c), username: c.user,
      entities: e.lista, synchronize: false, migrationsRun: false, logging: false });
    await ds.initialize();
    const runner = ds.createQueryRunner();
    try { await runner.createTable(e.orm.Table.create(ds.getMetadata(e.Pedido), ds.driver), false, false, false); }
    finally { await runner.release(); }
    await apply('20261207_create_erp_outbox.sql');
    await apply('20261209_outbox_revision_pagos.sql');
    await q(`INSERT INTO pedido (cliente_cuit,cliente_nombre,cliente_mail,external_id,erp_camino,total)
      VALUES ('TEST','CENTINELA FICTICIO','fixture@example.invalid','test-ng-centinela','NG',123)`);
    await q(`INSERT INTO checkout_wg_intento
      (id,ambito_hash,clave_hash,solicitud_hash,external_id,estado,solicitud,cotizacion,total_centavos,creado_ms,actualizado_ms)
      VALUES (?, ?, ?, ?, 'test-v4-centinela','COTIZADO','{}','{}',10001,1,1)`,
      ['00000000-0000-4000-8000-000000000001', 'a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)]);
    await q(`INSERT INTO erp_outbox (pedido_id,external_id,erp_camino,tipo,clave,hash_payload,payload,
      estado,accion,proximo_intento,creado) VALUES (1,'test-ng-centinela','NG','ALTA',?,?,'{}',
      'PENDIENTE','ENVIAR','2026-01-01','2026-01-01')`, ['d'.repeat(64), 'e'.repeat(64)]);
    await apply('20261216_checkout_wg_pago.sql');
    await q(`INSERT INTO checkout_wg_pago (id,clave_operacion,clave_referencia,intento_id,pedido_id,outbox_id,
      external_id,importe_centavos,evidencia,estado,creado_ms,actualizado_ms)
      VALUES (?,?,?,'00000000-0000-4000-8000-000000000001',1,1,'test-v5-centinela',10001,'{"ficticio":true}','REVISION',1,1)`,
      ['f'.repeat(64), '1'.repeat(64), '2'.repeat(64)]);
    const snapshot = require('./snapshot.cjs');
    const before = await snapshot(q);
    C.evidencia('antes-migracion', { identidad: identity, snapshot: before,
      manifestSha256: c.manifestSha256, migracionSha256: C.sha(sql(C.MIGRACION)) });
    // Solo guard negativo: UUID incorrecto, hasta EXECUTE; no llega al ALTER.
    await q('SET @checkout_expected_uuid=?', ['00000000-0000-4000-8000-000000000000']);
    let blocked = false;
    try { for (const s of C.validarMigracion(sql(C.MIGRACION)).slice(0, 4)) await q(s); }
    catch (error) { assert([1109,1146].includes(error.errno)); blocked = true; }
    assert(blocked); assert.deepEqual(await snapshot(q), before);
    await q('DEALLOCATE PREPARE wg_local_guard').catch(error => assert.equal(error.errno,1243));
    await q('SET @checkout_expected_uuid=?', [c.uuid]);
    for (const s of C.validarMigracion(sql(C.MIGRACION))) await q(s);
    const after = await snapshot(q);
    assert.deepEqual(after.datos, before.datos, 'Datos centinela alterados');
    for (const table of ['checkout_wg_pago', 'erp_outbox']) assert.equal(after.ddl[table], before.ddl[table]);
    for (const table of ['pedido', 'checkout_wg_intento']) assert.notEqual(after.ddl[table], before.ddl[table]);
    const constraints = await q(`SELECT TABLE_NAME tabla,CONSTRAINT_NAME nombre,CONSTRAINT_TYPE tipo,ENFORCED enforced
      FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME,CONSTRAINT_NAME`, [C.DB]);
    for (const nombre of ['uq_checkout_wg_pedido','fk_checkout_wg_pedido','ck_pedido_importe_por_camino'])
      assert.equal(constraints.filter(r => r.nombre === nombre).length, 1);
    for (const [tipo, cantidad] of [['FOREIGN KEY',4],['UNIQUE',3],['CHECK',3]])
      assert.equal(constraints.filter(r => r.tabla==='checkout_wg_pago' && r.tipo===tipo).length, cantidad);
    assert(constraints.filter(r => r.tipo==='CHECK').every(r => r.enforced==='YES'));
    const columns = await q(`SELECT TABLE_NAME tabla,COLUMN_NAME nombre,IS_NULLABLE nulo,
      DATA_TYPE tipo,NUMERIC_PRECISION precision_n,NUMERIC_SCALE escala
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND
      ((TABLE_NAME='pedido' AND COLUMN_NAME IN ('total','total_wg_centavos')) OR
       (TABLE_NAME='checkout_wg_intento' AND COLUMN_NAME='pedido_id')) ORDER BY TABLE_NAME,COLUMN_NAME`, [C.DB]);
    const cents = columns.find(r => r.nombre==='total_wg_centavos');
    assert.equal(cents.tipo,'decimal'); assert.equal(Number(cents.precision_n),32); assert.equal(Number(cents.escala),0);
    assert(columns.every(r => r.nulo==='YES'));
    for (const role of ['app', 'assert']) {
      const user = role === 'app' ? 'pedido_test' : 'pedido_assert';
      const password = randomBytes(32).toString('hex');
      await q(`CREATE USER '${user}'@'%' IDENTIFIED BY ?`, [password]);
      for (const table of ['pedido','checkout_wg_intento','erp_outbox','checkout_wg_pago']) {
        const grants = role === 'assert' ? 'SELECT,INSERT,UPDATE,DELETE' :
          table === 'pedido' ? 'SELECT,INSERT' : table === 'checkout_wg_intento' ? 'SELECT,INSERT,UPDATE' : 'SELECT';
        await q(`GRANT ${grants} ON \`${C.DB}\`.\`${table}\` TO '${user}'@'%'`);
      }
      fs.writeFileSync(`/run/private/${role}.json`, JSON.stringify({ ...c, user, password }), { mode: 0o600, flag: 'wx' });
    }
    C.evidencia('preparacion', { identidad: identity, manifestSha256: c.manifestSha256,
      antes: before, despues: after, constraints, columns, guardUuidRechazado: blocked,
      migracionSha256: C.sha(sql(C.MIGRACION)), financieroSha256: C.sha(sql('20261216_checkout_wg_pago.sql')) });
    console.log(JSON.stringify({ fase: phase, datosCentinelasIntactos: true, tablasAlteradas: ['pedido','checkout_wg_intento'] }));
  } finally { if (ds?.isInitialized) await ds.destroy(); await conn.end(); }
}
if (require.main === module) main().catch(error => {
  console.error(JSON.stringify({ fase: process.argv[2], completada: false,
    codigo: /^ER_[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'ENSAYO_DETENIDO' })); process.exitCode = 1;
});
