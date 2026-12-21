'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const C = require('./common.cjs');
const snapshot = require('./snapshot.cjs');
async function main() {
  C.autorizar('PROBAR_WG_PEDIDO');
  const c = C.perfil(false), verificar = C.perfil('assert');
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection(C.opciones(verificar));
  try {
  const q = async (sql, args) => (await conn.query(sql, args))[0];
  const identity = await C.identidad(q, c);
  const prepText = fs.readFileSync('/evidence/preparacion.json');
  assert.equal(C.sha(prepText), fs.readFileSync('/evidence/preparacion.json.sha256','utf8').split(' ')[0]);
  const prep = JSON.parse(prepText);
  assert.equal(prep.identidad.uuid, identity.uuid); assert.equal(prep.manifestSha256, c.manifestSha256);
  assert.deepEqual(await snapshot(q, true), prep.despues, 'Centinelas o DDL cambiaron desde B');
  const e = require('../v5-financiero-mysql/common.cjs').entidades();
  const { CheckoutWgIntentoService } = require('../../dist/src/erp/checkout-wg/checkout-wg-intento.service');
  const pools = [], casos = [];
  const crearDS = async () => {
    const ds = new e.orm.DataSource({ type: 'mysql', ...C.opciones(c), username: c.user,
      entities: e.lista, synchronize: false, migrationsRun: false, logging: false });
    await ds.initialize(); pools.push(ds); return ds;
  };
  const OWNER = '9'.repeat(64), scope = C.sha(JSON.stringify(['titular-checkout-wg', OWNER]));
  let a, b;
  try {
    a = await crearDS(); b = await crearDS();
    await C.identidad(async (sql, args) => a.query(sql, args), c);
    await C.identidad(async (sql, args) => b.query(sql, args), c);
    const sa = new CheckoutWgIntentoService(a), sb = new CheckoutWgIntentoService(b);
    const seed = async (importe = '10001') => {
      const id = randomUUID(), externalId = 'test-' + randomUUID().replaceAll('-','');
      const hasta = String(Date.now() + 3600000);
      // Fixture de persistencia, no cotizacion comercial ni reserva real.
      await a.manager.insert(e.CheckoutWgIntento, { id, external_id: externalId,
        ambito_hash: scope, clave_hash: C.sha(randomUUID()), solicitud_hash: C.sha(randomUUID()),
        estado: 'RESERVADO', solicitud: {}, total_centavos: importe,
        cotizacion: { alcance: 'PRESUPUESTO_V3', moneda: 'PES', vigenteHastaMs: hasta,
          totalCentavos: importe, alta: { cliente: { dni: 'TEST', razonSocial: 'FICTICIO' },
            pago: { medio: 'NAVE' }, envio: { modo: 'retira', direccion: '' } } },
        reserva: { estadoRemoto: 'reservado', venceEnMs: hasta }, creado_ms: String(Date.now()), actualizado_ms: String(Date.now()) });
      return { id, externalId, importe };
    };
    const numero = await seed();
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) =>
      (i % 2 ? sa : sb).materializarPedido(numero.id, OWNER)));
    C.evidencia('concurrencia', { cantidad: 12, resultados: results.map(r => r.status === 'fulfilled'
      ? { ok: true, pedidoId: r.value.pedidoId } : { ok: false, codigo: r.reason?.code ?? 'ERROR_TRANSACCION' }) });
    assert(results.every(r => r.status === 'fulfilled'));
    const ids = results.map(r => r.value.pedidoId); assert.equal(new Set(ids).size, 1); assert(ids[0] > 0);
    const [local] = await q('SELECT id,total,total_wg_centavos,erp_camino,external_id FROM pedido WHERE external_id=?', [numero.externalId]);
    assert.equal(local.total, null); assert.equal(local.total_wg_centavos, '10001'); assert.equal(local.erp_camino,'WG');
    const [cuenta] = await q('SELECT COUNT(*) n FROM pedido WHERE external_id=?', [numero.externalId]); assert.equal(Number(cuenta.n),1);
    casos.push({ caso: 'concurrencia', llamadas: 12, pedidos: 1, reenvios: 11 });
    async function rechaza(nombre, sql, args, errno) {
      await conn.beginTransaction();
      try { await assert.rejects(q(sql,args), err => err.errno === errno); }
      finally { await conn.rollback(); }
      casos.push({ caso: nombre, rechazado: true, errno });
    }
    const otro = await seed();
    await rechaza('UNIQUE vinculo', 'UPDATE checkout_wg_intento SET pedido_id=? WHERE id=?', [local.id, otro.id], 1062);
    await rechaza('FK inexistente', 'UPDATE checkout_wg_intento SET pedido_id=2147483647 WHERE id=?', [otro.id], 1452);
    await rechaza('FK RESTRICT', 'DELETE FROM pedido WHERE id=?', [local.id], 1451);
    await rechaza('UNIQUE externalId intento', 'UPDATE checkout_wg_intento SET external_id=? WHERE id=?', [numero.externalId, otro.id], 1062);
    await rechaza('UNIQUE clave intento', 'UPDATE checkout_wg_intento SET clave_hash=(SELECT k FROM (SELECT clave_hash k FROM checkout_wg_intento WHERE id=?) s) WHERE id=?', [numero.id,otro.id], 1062);
    for (const amount of ['0', '-1', null])
      await rechaza('CHECK centavos WG ' + String(amount), 'UPDATE pedido SET total_wg_centavos=? WHERE id=?', [amount,local.id],3819);
    await rechaza('CHECK legado WG', 'UPDATE pedido SET total=100 WHERE id=?', [local.id],3819);
    await rechaza('CHECK legado NG null', 'UPDATE pedido SET total=NULL WHERE id=1', [],3819);
    await rechaza('CHECK centavos NG', 'UPDATE pedido SET total_wg_centavos=100 WHERE id=1', [],3819);
    await rechaza('overflow DECIMAL', 'UPDATE pedido SET total_wg_centavos=? WHERE id=?', ['1'+'0'.repeat(32),local.id],1264);
    for (const importe of ['1','9007199254740993','99999999999999999999999999999999']) {
      const row = await seed(importe); const r = await sa.materializarPedido(row.id, OWNER);
      const [stored] = await q('SELECT total_wg_centavos,total FROM pedido WHERE id=?',[r.pedidoId]);
      assert.equal(typeof stored.total_wg_centavos,'string'); assert.equal(stored.total_wg_centavos,importe); assert.equal(stored.total,null);
      casos.push({ caso: 'precision DECIMAL', digitos: importe.length, exacto: true });
    }
    const [cast] = await q("SELECT CAST('100.5' AS DECIMAL(32,0)) redondeado");
    casos.push({ caso: 'limite SQL', decimalFraccionarioSeRedondea: cast.redondeado === '101', requiereValidacionDeCentavosEnteros: true });
    // Inyecta el fallo en el runner de prueba, nunca modifica codigo del servicio.
    const roto = await crearDS(), original = roto.createQueryRunner.bind(roto);
    roto.createQueryRunner = (...args) => {
      const runner = original(...args);
      runner.manager.save = async () => { throw Error('FALLO_PRUEBA_ANTES_COMMIT'); };
      return runner;
    };
    const rollback = await seed();
    await assert.rejects(new CheckoutWgIntentoService(roto).materializarPedido(rollback.id, OWNER), /FALLO_PRUEBA_ANTES_COMMIT/);
    const [noPedido] = await q('SELECT COUNT(*) n FROM pedido WHERE external_id=?',[rollback.externalId]);
    const [sinVinculo] = await q('SELECT pedido_id FROM checkout_wg_intento WHERE id=?',[rollback.id]);
    assert.equal(Number(noPedido.n),0); assert.equal(sinVinculo.pedido_id,null);
    await sa.materializarPedido(rollback.id, OWNER);
    casos.push({ caso: 'rollback real despues INSERT antes enlace', recuperado: true });
    const ack = await seed(), perdido = await crearDS(), crearRunner = perdido.createQueryRunner.bind(perdido);
    perdido.createQueryRunner = (...args) => {
      const runner = crearRunner(...args), commit = runner.commitTransaction.bind(runner);
      runner.commitTransaction = async () => { await commit(); throw Error('ACK_SIMULADO_DESPUES_COMMIT_REAL'); };
      return runner;
    };
    await assert.rejects(new CheckoutWgIntentoService(perdido).materializarPedido(ack.id, OWNER), /ACK_SIMULADO/);
    await perdido.destroy();
    const nuevo = await crearDS(), recuperado = await new CheckoutWgIntentoService(nuevo).materializarPedido(ack.id, OWNER);
    const [durable] = await q('SELECT COUNT(*) n FROM pedido WHERE external_id=?',[ack.externalId]);
    assert(recuperado.pedidoId > 0); assert.equal(Number(durable.n),1); assert.equal(recuperado.externalId,ack.externalId);
    casos.push({ caso: 'COMMIT real ACK perdido simulado pool recreado', pedidos: 1, recuperado: true });
    // Compatibilidad de FK financieras: SQL ficticio en rollback, no servicio V5.
    await conn.beginTransaction();
    try {
      await q(`INSERT INTO checkout_wg_pago (id,clave_operacion,clave_referencia,intento_id,pedido_id,
        external_id,importe_centavos,evidencia,estado,creado_ms,actualizado_ms)
        VALUES (?,?,?,?,?, ?,10001,'{"fixture":true}','REVISION',1,1)`,
        [C.sha(randomUUID()),C.sha(randomUUID()),C.sha(randomUUID()),numero.id,local.id,numero.externalId]);
    } finally { await conn.rollback(); }
    casos.push({ caso: 'FK V5 hacia intento y pedido nuevos', aceptadoEnRollback: true });
    const final = await snapshot(q,true);
    assert.deepEqual(final, prep.despues, 'Centinelas o DDL alterados');
    C.evidencia('resultados', { identidad: identity, manifestSha256: c.manifestSha256,
      casos, centinelasIntactos: true, snapshotFinal: final,
      ack: 'COMMIT MySQL real, fallo de confirmacion inyectado; sin cortar red ni reiniciar servidor',
      proveedoresReales: false, financieroV5Ejecutado: false });
    console.log(JSON.stringify({ completado: true, grupos: casos.length, centinelasIntactos: true }));
  } finally {
    for (const ds of pools) if (ds.isInitialized) await ds.destroy();
  }
  } finally { await conn.end(); }
}
if (require.main === module) main().catch(error => {
  console.error(JSON.stringify({ completado: false, codigo: /^ER_[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'ENSAYO_DETENIDO' }));
  process.exitCode = 1;
});
