'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const sha = value => createHash('sha256').update(value).digest('hex');
const BASE = '/baseline', ROOT = path.resolve(__dirname, '../..');
const PIN = {
  container: 'mysql_wg_v5_descartable', containerId: '8fb14d690fda0457a912e71f756019f96ae038e0b3397f0c7ebd2bbc4c8450d4',
  network: 'wetech_v5_fin_test_net', networkId: 'dd93687407f88cde23ab9b814d101b62d697483da0e868e58ff64f70eb65562f',
  volume: 'wetech_v5_fin_test_data', hostname: 'wg-v5-fin-test', uuid: 'f8a42009-fa6d-11f1-af33-e68ee01c247e',
  mysqlImage: 'sha256:6cd09145362dfe6831b14545de3d5fd6cc75c37cfd6ef8561429c1fc73518b39',
  nodeImage: 'sha256:f7f0a3a2f851d26560bd381e810e12f099a5c20ff480d021b82a7bfe8cbc748f',
  baseSha: '404713d9beafe187590469009ebeda72559a3a0a060c238e91744e382a3b8b32',
  baseManifest: '81e1ac72be3cfb30cfd18a59b5f7b12b2bfeffc0cb342be04d23c6a0b96ef092',
  externalId: 'test-fin-v5-63', pedidoId: 64,
  residualId: 'd3f3e6b4-3471-482f-90b8-90d552883446', residualExternal: 'test-fin-v5-1',
};
function clasificar(error) {
  const e=error?.driverError??error;
  const errno=Number(e?.errno);
  return { errno:Number.isInteger(errno)&&errno>0?errno:null,
    code:typeof e?.code==='string'&&/^[A-Z0-9_]{1,80}$/.test(e.code)?e.code:null,
    clase:[1142,1143].includes(errno)?'PERMANENTE_PERMISOS':
      errno===1213?'TRANSITORIO_DEADLOCK':errno===1205?'TRANSITORIO_TIMEOUT':
      errno===1062?'CONFLICTO_UNIQUE':'OTRO_O_INDETERMINADO' };
}
function validarPermisos(grants, corregido) {
  const esperado={checkout_wg_pago:['INSERT','SELECT','UPDATE'],checkout_wg_intento:['INSERT','SELECT','UPDATE'],
    erp_outbox:['INSERT','SELECT','UPDATE'],pedido:corregido?['SELECT','UPDATE']:['SELECT']};
  const encontrados={};
  for(const g of grants){
    assert(!/WITH GRANT OPTION/i.test(g));
    if(/^GRANT USAGE ON \*\.\* TO (?:'v5_test'@'%'|`v5_test`@`%`)$/.test(g))continue;
    const m=/^GRANT ([A-Z, ]+) ON `we_tech_checkout_test`\.`([a-z_]+)` TO (?:'v5_test'@'%'|`v5_test`@`%`)$/.exec(g);
    assert(m&&esperado[m[2]],'Grant global, rol, esquema o tabla no autorizado');
    assert(!encontrados[m[2]],'Grant repetido');
    encontrados[m[2]]=m[1].split(',').map(v=>v.trim()).sort();
  }
  assert.deepEqual(encontrados,esperado,'Permisos deben coincidir exactamente');
  return esperado;
}
async function esperar16(work) {
  // Incluso un throw sincrono se convierte en rechazo; los 16 arrancan y terminan.
  return Promise.allSettled(Array.from({length:16},(_,i)=>Promise.resolve().then(()=>work(i))));
}
function validarOverlay(root=ROOT, esperado=process.env.V5_G1_MANIFEST_SHA256) {
  assert.match(esperado??'',/^[a-f0-9]{64}$/,'Falta hash del overlay aprobado');
  const text=fs.readFileSync(path.join(root,'INPUTS.sha256'),'utf8');assert.equal(sha(text),esperado);
  for(const line of text.trim().split('\n')){
    const m=/^([a-f0-9]{64})  ([A-Za-z0-9_./-]+)$/.exec(line);
    assert(m&&!m[2].split('/').includes('..')&&!path.isAbsolute(m[2]));
    const file=path.join(root,m[2]);assert(fs.realpathSync(file).startsWith(root+path.sep));assert.equal(sha(fs.readFileSync(file)),m[1]);
  }
  return JSON.parse(fs.readFileSync(path.join(root,'OVERLAY.json'),'utf8'));
}
function perfil(admin=false) {
  const meta=validarOverlay();
  const C=require(BASE+'/scripts/v5-financiero-mysql/common.cjs');
  assert.equal(sha(fs.readFileSync(BASE+'/INPUTS.sha256')),PIN.baseManifest);
  const c=C.configuracion(admin);assert.equal(c.uuid,PIN.uuid);assert.equal(c.hostname,PIN.hostname);assert.equal(c.manifestSha256,PIN.baseManifest);
  for(const key of ['CHECKOUT_WG_HTTP_ACTIVO','CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS'])assert.equal(process.env[key],'false');
  assert.equal(sha(fs.readFileSync(BASE+'/dist/src/erp/checkout-wg/checkout-wg-financiero.service.js')),meta.financieroCompiladoSha256);
  return {C,c,meta};
}
function autorizar(mode){assert.equal(process.env.V5_G1_AUTORIZACION,mode);assert.equal(fs.statSync('/evidence').mode&0o077,0);}
function evidencia(name,value){assert.match(name,/^[a-z0-9-]+$/);const file=name+'.json',text=JSON.stringify(value,null,2)+'\n';fs.writeFileSync('/evidence/'+file,text,{mode:0o600,flag:'wx'});fs.writeFileSync('/evidence/'+file+'.sha256',sha(text)+'  '+file+'\n',{mode:0o600,flag:'wx'});}
function leerEvidencia(name){const text=fs.readFileSync('/evidence/'+name+'.json');assert.equal(sha(text),fs.readFileSync('/evidence/'+name+'.json.sha256','utf8').split(' ')[0]);return JSON.parse(text);}
async function identidad(q,c){const [r]=await q('SELECT @@server_uuid uuid,@@hostname hostname,VERSION() version,DATABASE() db,@@innodb_flush_log_at_trx_commit flush_log');assert.equal(r.uuid,PIN.uuid);assert.equal(r.hostname,PIN.hostname);assert.equal(r.version.split('-')[0],'8.0.46');assert.equal(r.db,'we_tech_checkout_test');assert.equal(Number(r.flush_log),1);assert.equal(c.uuid,r.uuid);return r;}
async function protegido(q){
  const rows=await q('SELECT * FROM checkout_wg_intento WHERE id=?',[PIN.residualId]);assert.equal(rows.length,1);const r=rows[0];
  const pago=typeof r.pago==='string'?JSON.parse(r.pago):r.pago;
  assert.equal(r.external_id,PIN.residualExternal);assert.equal(r.estado,'PAGO_PREPARADO');assert.equal(r.total_centavos,'10001');assert.equal(pago.operacion,'00ca6cf7-df3e-44a7-ac4a-51b2bafe35e3');
  const [refs]=await q('SELECT (SELECT COUNT(*) FROM checkout_wg_pago WHERE external_id=?) ledger,(SELECT COUNT(*) FROM erp_outbox WHERE external_id=?) outbox',[PIN.residualExternal,PIN.residualExternal]);assert.equal(Number(refs.ledger),0);assert.equal(Number(refs.outbox),0);
  return {pedido:sha(JSON.stringify(await q('SELECT * FROM pedido ORDER BY id'))),
    intentoV4:sha(JSON.stringify(await q("SELECT * FROM checkout_wg_intento WHERE external_id='test-v4-no-tocar'"))),
    outboxNG:sha(JSON.stringify(await q("SELECT * FROM erp_outbox WHERE erp_camino='NG' ORDER BY id"))),residual:sha(JSON.stringify(rows)),
    intentosAjenos:sha(JSON.stringify(await q('SELECT * FROM checkout_wg_intento WHERE external_id<>? ORDER BY id',[PIN.externalId]))),
    ledgerAjeno:sha(JSON.stringify(await q('SELECT * FROM checkout_wg_pago WHERE external_id<>? ORDER BY id',[PIN.externalId]))),
    outboxAjeno:sha(JSON.stringify(await q('SELECT * FROM erp_outbox WHERE external_id<>? ORDER BY id',[PIN.externalId])))};
}
async function libre(q){const [p]=await q('SELECT id,erp_camino,estado FROM pedido WHERE external_id=?',[PIN.externalId]);assert(p&&p.id===PIN.pedidoId&&p.erp_camino==='WG'&&p.estado==='PENDIENTE');for(const t of ['checkout_wg_intento','checkout_wg_pago','erp_outbox']){const [r]=await q('SELECT COUNT(*) n FROM '+t+' WHERE external_id=?',[PIN.externalId]);assert.equal(Number(r.n),0,'Namespace ya usado: detener, no limpiar');}}
async function metricas(q){const errors=await q('SELECT ERROR_NUMBER numero,SUM_ERROR_RAISED cantidad FROM performance_schema.events_errors_summary_global_by_error WHERE ERROR_NUMBER IN (1142,1143,1205,1213,1062) ORDER BY ERROR_NUMBER');const [locks]=await q("SELECT COUNT cantidad FROM information_schema.INNODB_METRICS WHERE NAME='lock_deadlocks'");const [up]=await q("SHOW GLOBAL STATUS LIKE 'Uptime'");return{errores:Object.fromEntries(errors.map(r=>[r.numero,Number(r.cantidad)])),deadlocks:Number(locks.cantidad),uptime:Number(up.Value)};}
function delta(before,after){assert(after.uptime>=before.uptime,'Servidor reiniciado');const result={errores:{},deadlocks:after.deadlocks-before.deadlocks};assert(result.deadlocks>=0);for(const [n,v]of Object.entries(before.errores)){result.errores[n]=after.errores[n]-v;assert(result.errores[n]>=0,'Contadores reiniciados');}return result;}
module.exports={PIN,BASE,ROOT,sha,clasificar,validarPermisos,esperar16,validarOverlay,perfil,autorizar,evidencia,leerEvidencia,identidad,protegido,libre,metricas,delta};
