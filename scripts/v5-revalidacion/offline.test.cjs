'use strict';
const {test}=require('node:test'),a=require('node:assert/strict');
const {validarSQL,indicePermitido}=require('./policy.cjs');
test('blocks schema changes, deletion and writes to pedido including qualified names',()=>{
 for(const sql of ['DROP TABLE pedido','ALTER TABLE checkout_wg_pago ADD x INT','DELETE FROM checkout_wg_pago',
  'UPDATE pedido SET estado=?','UPDATE `we_tech_checkout_test`.`pedido` SET estado=?',
  'INSERT INTO pedido (id) VALUES (?)','REPLACE INTO pedido VALUES (?)','GRANT UPDATE ON pedido TO user',
  'SET FOREIGN_KEY_CHECKS=0','SET GLOBAL innodb_lock_wait_timeout=1'])a.throws(()=>validarSQL(sql));
});
test('accepts tested financial operations and row locks without SQL values',()=>{
 for(const sql of ['SELECT id FROM pedido WHERE id=? FOR UPDATE','INSERT INTO checkout_wg_pago (pedido_id) VALUES (?)',
  'UPDATE erp_outbox SET estado=? WHERE id=?','START TRANSACTION','COMMIT','ROLLBACK','SET SESSION innodb_lock_wait_timeout=1'])
  a.doesNotThrow(()=>validarSQL(sql));
});
test('preserves original residual and previous successful group namespaces',()=>{
 for(const index of [0,1,61,62,63,64,2.5,NaN])a.equal(indicePermitido(index),false);
 for(const index of [2,16,32,60])a.equal(indicePermitido(index),true);
});
