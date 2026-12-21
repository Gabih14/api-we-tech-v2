'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),H=require('./common.cjs');
const grants=corrected=>['GRANT USAGE ON *.* TO `v5_test`@`%`',
 ...['checkout_wg_pago','checkout_wg_intento','erp_outbox'].map(t=>'GRANT SELECT, INSERT, UPDATE ON `we_tech_checkout_test`.`'+t+'` TO `v5_test`@`%`'),
 'GRANT '+(corrected?'SELECT, UPDATE':'SELECT')+' ON `we_tech_checkout_test`.`pedido` TO `v5_test`@`%`'];
test('acepta exactamente permisos anteriores y corregidos en fases distintas',()=>{
 a.doesNotThrow(()=>H.validarPermisos(grants(false),false));a.doesNotThrow(()=>H.validarPermisos(grants(true),true));
 a.throws(()=>H.validarPermisos(grants(false),true));a.throws(()=>H.validarPermisos(grants(true),false));
});
for(const extra of ['GRANT SELECT ON *.* TO `v5_test`@`%`','GRANT ALL PRIVILEGES ON `we_tech_checkout_test`.* TO `v5_test`@`%`',
 'GRANT `role`@`%` TO `v5_test`@`%`','GRANT SELECT ON `mysql`.`user` TO `v5_test`@`%`'])
 test('bloquea concesion adicional '+extra.split(' ON ')[0],()=>a.throws(()=>H.validarPermisos([...grants(true),extra],true)));
test('bloquea DELETE, INSERT de pedido y GRANT OPTION',()=>{
 for(const bad of ['SELECT, UPDATE, DELETE','SELECT, INSERT, UPDATE']){
  const list=grants(true);list[4]=list[4].replace('SELECT, UPDATE',bad);a.throws(()=>H.validarPermisos(list,true));
 }
 const list=grants(true);list[4]+=' WITH GRANT OPTION';a.throws(()=>H.validarPermisos(list,true));
});
for(const [errno,clase]of [[1142,'PERMANENTE_PERMISOS'],[1143,'PERMANENTE_PERMISOS'],[1213,'TRANSITORIO_DEADLOCK'],[1205,'TRANSITORIO_TIMEOUT'],[1062,'CONFLICTO_UNIQUE']])
 test('clasifica '+errno+' sin perder causa interna ni loguear SQL',()=>{
  const r=H.clasificar({driverError:{errno,code:'ER_SYNTHETIC',sql:'SECRET',sqlMessage:'SECRET'}});a.equal(r.clase,clase);a(!JSON.stringify(r).includes('SECRET'));
 });
test('allSettled espera 16 incluso ante rechazo temprano y throw sincrono',async()=>{
 let started=0,completed=0;
 const result=await H.esperar16(i=>{started++;if(i===0){completed++;throw Error('SYNTHETIC');}
  return new Promise((resolve,reject)=>setTimeout(()=>{completed++;i===1?reject(Error('SYNTHETIC')):resolve(i);},i===1?0:5));});
 a.equal(started,16);a.equal(completed,16);a.equal(result.filter(r=>r.status==='fulfilled').length,14);a.equal(result.length,16);
});
test('24 deadlocks historicos no se confunden con nuevos; no resetea contadores',()=>{
 const before={uptime:10,deadlocks:24,errores:{1142:11,1205:0,1213:24}};
 a.equal(H.delta(before,{...before,uptime:11}).deadlocks,0);
 a.equal(H.delta(before,{uptime:12,deadlocks:26,errores:{1142:11,1205:1,1213:26}}).errores[1213],2);
 a.throws(()=>H.delta(before,{uptime:1,deadlocks:0,errores:{1142:0,1205:0,1213:0}}));
});
test('propuesta GRANT tiene una sola sentencia y apunta a cuenta/tabla exactas',()=>{
 const sql=require('node:fs').readFileSync(require('node:path').join(__dirname,'grant-pedido.sql'),'utf8').replace(/--[^\n]*/g,'').trim();
 a.equal(sql,"GRANT UPDATE ON `we_tech_checkout_test`.`pedido` TO 'v5_test'@'%';");
});
