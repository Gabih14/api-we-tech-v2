'use strict';
// Test-only overlay. Baseline artifact and financial implementation stay read-only.
const assert=require('node:assert/strict');
const H=require('../v5-grupo1/common.cjs');
const C=require('/baseline/scripts/v5-financiero-mysql/common.cjs');
const {validarSQL}=require('./policy.cjs');
const sqlErrors=[];
const own="external_id REGEXP '^test-fin-v5-([2-9]|[1-5][0-9]|60)$'";
async function protectedRows(ds){
 const result={};
 for(const table of ['pedido','checkout_wg_intento','checkout_wg_pago','erp_outbox']){
  const where=table==='pedido'?'':` WHERE NOT (${own})`;
  result[table]=H.sha(JSON.stringify(await ds.query(`SELECT * FROM ${table}${where} ORDER BY id`)));
 }
 return result;
}
async function metrics(){
 const {c}=H.perfil(true),conn=await require('mysql2/promise').createConnection(C.opciones(c));
 try{return await H.metricas(async(s,p)=>(await conn.query(s,p))[0]);}finally{await conn.end();}
}
async function iniciarEjercicio(ds){
 for(const table of ['checkout_wg_intento','checkout_wg_pago','erp_outbox']){
  const [r]=await ds.query(`SELECT COUNT(*) n FROM ${table} WHERE ${own}`);
  assert.equal(Number(r.n),0,'Namespace already occupied; never delete/reuse');
 }
 const protegido=await protectedRows(ds),metricas=await metrics();
 C.evidencia('baseline-completo',{protegido,metricas,namespace:'test-fin-v5-2..60',originalesPreservados:true});
 return {protegido,metricas};
}
async function finalizarEjercicio(ds,before){
 const protegido=await protectedRows(ds),after=await metrics();assert.deepEqual(protegido,before.protegido);
 const delta=H.delta(before.metricas,after);assert.equal(delta.errores[1142]??0,0);assert.equal(delta.errores[1143]??0,0);
 C.evidencia('metricas-completo',{before:before.metricas,after,delta,sqlErrors,protegido,sinCambiosPrevios:true});
}
async function conectar(c){
 H.perfil();
 const e=C.entidades(),ds=new e.orm.DataSource({type:'mysql',...C.opciones(c),username:c.user,
  entities:e.lista,synchronize:false,migrationsRun:false,logging:false,extra:{connectionLimit:8,decimalNumbers:false}});
 await ds.initialize();
 try{
  await H.identidad((s,p)=>ds.query(s,p),c);
  const [user]=await ds.query('SELECT CURRENT_USER() cuenta');assert.equal(user.cuenta,'v5_test@%');
  H.validarPermisos((await ds.query('SHOW GRANTS')).map(r=>String(Object.values(r)[0])),true);
  assert.deepEqual((await ds.query('SHOW TABLES')).map(r=>Object.values(r)[0]).sort(),['checkout_wg_intento','checkout_wg_pago','erp_outbox','pedido']);
  const create=ds.createQueryRunner.bind(ds);
  ds.createQueryRunner=(...args)=>{const r=create(...args),query=r.query.bind(r);r.query=async(...params)=>{
   const sql=String(params[0]);
   validarSQL(sql);
   try{return await query(...params);}catch(error){sqlErrors.push({...H.clasificar(error),sentencia:/^\s*([A-Z]+)/i.exec(sql)?.[1]?.toUpperCase()});throw error;}
  };return r;};
  return {ds,...e};
 }catch(error){await ds.destroy();throw error;}
}
module.exports={...C,configuracion:(admin=false)=>H.perfil(admin).c,conectar,iniciarEjercicio,finalizarEjercicio};
