'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const C=require('./common.cjs');
const sql=fs.readFileSync(path.join(C.ROOT,'migrations',C.MIGRACION),'utf8');
test('target is the new joint container, never either previous MySQL',()=>{
 a.equal(C.HOST,'mysql_wg_v4_v5_descartable');a.equal(C.HOSTNAME,'wg-v4-v5-test');a.equal(C.DB,'we_tech_checkout_test');
 a.equal(C.flags.WG_API_ACTIVA,'false');a.equal(C.flags.WG_DESPACHO_ACTIVO,'false');
});
test('migration scope explicitly includes shared pedido and intento only',()=>{
 const statements=C.validarMigracion(sql);a.equal(statements.length,7);
 a.deepEqual(statements.filter(s=>s.startsWith('ALTER')).map(s=>/^ALTER TABLE (\w+)/.exec(s)[1]),['pedido','checkout_wg_intento']);
});
test('guard rejects extra mutations rather than silently applying them',()=>{
 for(const extra of ['DROP TABLE pedido','INSERT INTO pedido VALUES (1)','DELETE FROM erp_outbox','ALTER TABLE stk_existencia ADD x INT'])
  a.throws(()=>C.validarMigracion(sql+'\n'+extra+';'));
});
