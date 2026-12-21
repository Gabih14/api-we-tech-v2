'use strict';
// Solo inspect-before, inspect-after y UN grupo de registrarVerificado. No dispatcher.
const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const H=require('./common.cjs');
async function main(){
 const mode=process.argv[2];assert(['inspect-before','inspect-after','run'].includes(mode));
 H.autorizar(mode==='run'?'REPETIR_SOLO_GRUPO1_V5':'INSPECCIONAR_GRUPO1_V5');
 const {C,c}=H.perfil(),admin=H.perfil(true).c;
 const root=await require('mysql2/promise').createConnection(C.opciones(admin));
 const q=async(sql,args)=>(await root.query(sql,args))[0];
 const pools=[],sqlErrors=[];let stage='inspeccion',settled=null,pre=null,input=null,metricsBefore=null,identidad=null;
 try{
  identidad=await H.identidad(q,admin);
  const e=C.entidades();
  async function conectar(label){
   const ds=new e.orm.DataSource({type:'mysql',...C.opciones(c),username:c.user,entities:e.lista,
    synchronize:false,migrationsRun:false,logging:false,extra:{connectionLimit:8,decimalNumbers:false}});
   await ds.initialize();pools.push(ds);
   await H.identidad((s,p)=>ds.query(s,p),c);
   const [account]=await ds.query('SELECT CURRENT_USER() cuenta');assert.equal(account.cuenta,'v5_test@%');
   const grants=(await ds.query('SHOW GRANTS')).map(r=>String(Object.values(r)[0]));H.validarPermisos(grants,mode!=='inspect-before');
   const tables=(await ds.query('SHOW TABLES')).map(r=>Object.values(r)[0]).sort();
   assert.deepEqual(tables,['checkout_wg_intento','checkout_wg_pago','erp_outbox','pedido']);
   const [columns]=await ds.query("SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='checkout_wg_intento' AND COLUMN_NAME='pedido_id'");
   assert.equal(Number(columns.n),0,'No mezclar migracion de pedido local con V5');
   const crear=ds.createQueryRunner.bind(ds);
   ds.createQueryRunner=(...args)=>{
    const r=crear(...args),query=r.query.bind(r);
    r.query=async(...params)=>{try{return await query(...params);}catch(error){
     sqlErrors.push({pool:label,etapa:stage,...H.clasificar(error),sentencia:/^\s*(SELECT|INSERT|UPDATE|COMMIT|ROLLBACK)/i.exec(String(params[0]))?.[1]?.toUpperCase()??'OTRA'});throw error;}};
    return r;
   };
   return ds;
  }
  const a=await conectar('A');
  pre=await H.protegido(q);await H.libre(q);metricsBefore=await H.metricas(q);
  // Conserva los hashes registrados en el diagnostico original, no solo un nuevo baseline.
  assert.equal(pre.pedido,'e958f27635f0e465f98ea3b17bc7ff9693583c087598ab5c9920cddbba1837e4');
  assert.equal(pre.intentoV4,'5516defb106dfe7c176c071280f52d035f15e35dd747d08856b2e332310c6f45');
  assert.equal(pre.outboxNG,'cea2d7976c7dba2d60268e7735b34ee53703320e5e64d0673b0861baf0c4ce48');
  if(mode!=='inspect-before'){
   const r=a.createQueryRunner();await r.connect();await r.startTransaction();
   try{const rows=await r.query('SELECT id FROM pedido WHERE id=? FOR UPDATE',[H.PIN.pedidoId]);assert.equal(rows[0].id,H.PIN.pedidoId);}
   finally{await r.rollbackTransaction();await r.release();}
  }
  if(mode!=='run'){
   if(mode==='inspect-after')assert.deepEqual(pre,H.leerEvidencia('inspect-before').protegido);
   H.evidencia(mode,{modo:mode,identidad,protegido:pre,metricas:metricsBefore,grants:(await a.query('SHOW GRANTS')).map(r=>String(Object.values(r)[0])),forUpdateVerificado:mode==='inspect-after'});
   console.log(JSON.stringify({modo:mode,ok:true,forUpdateVerificado:mode==='inspect-after'}));return;
  }
  const inspected=H.leerEvidencia('inspect-after');assert.deepEqual(pre,inspected.protegido);
  assert(!fs.existsSync('/evidence/entrada.json')&&!fs.existsSync('/evidence/resultados.json'),'No repetir ni sobrescribir');
  const b=await conectar('B');
  input={intentoId:randomUUID(),externalId:H.PIN.externalId,operacionPreparacion:randomUUID(),
   operacion:'test-pago-'+randomUUID(),referencia:'test-ref-'+randomUUID(),medio:'NAVE',tarjeta:'credito',
   importeCentavos:'10001',moneda:'ARS',acreditado:true,identidadVerificada:true};
  // Se fija la entrada ANTES de la primera escritura y del primer aviso.
  H.evidencia('entrada',{evento:input,fixture:true,proveedorReal:false});
  H.evidencia('baseline-run',{identidad,protegido:pre,metricas:metricsBefore});
  stage='fixture';
  await a.transaction(async manager=>{await manager.insert(e.CheckoutWgIntento,{
   id:input.intentoId,ambito_hash:H.sha(input.intentoId+'ambito'),clave_hash:H.sha(input.intentoId+'clave'),
   solicitud_hash:H.sha(input.intentoId+'solicitud'),external_id:input.externalId,estado:'PAGO_PREPARADO',
   solicitud:{medio:'online',productos:[]},cotizacion:{},total_centavos:'10001',reserva:{venceEnMs:'1'},
   pago:{operacion:input.operacionPreparacion,referencia:'test-preparado-grupo1'},error:null,creado_ms:'1',actualizado_ms:'1'});});
  stage='registro';let portCalls=0;
  const port={habilitado:false,enviar:async()=>{portCalls++;throw Error('ADAPTADOR_DESHABILITADO');},consultar:async()=>{portCalls++;throw Error('ADAPTADOR_DESHABILITADO');}};
  const services=[new e.CheckoutWgFinancieroService(a,port),new e.CheckoutWgFinancieroService(b,port)];
  const started=Date.now(),durations=[];
  settled=await H.esperar16(async i=>{const start=Date.now();try{return await services[i%2].registrarVerificado(structuredClone(input));}finally{durations[i]=Date.now()-start;}});
  // Todos terminaron ANTES de consultar resultados o cerrar cualquiera de los pools.
  const summary=settled.map((r,i)=>r.status==='fulfilled'?{indice:i,pool:i%2?'B':'A',ok:true,ms:durations[i],...r.value}:
   {indice:i,pool:i%2?'B':'A',ok:false,ms:durations[i],...H.clasificar(r.reason),respuesta:r.reason?.getResponse?.()?.code??null});
  H.evidencia('avisos',{resultados:summary,todosTerminados:true,erroresSQL:sqlErrors});
  const metricsAfter=await H.metricas(q),changes=H.delta(metricsBefore,metricsAfter);
  const protectedAfter=await H.protegido(q);
  H.evidencia('resultados',{identidad,entradaSha256:H.sha(fs.readFileSync('/evidence/entrada.json')),resultados:summary,
   tiempoMs:Date.now()-started,antes:metricsBefore,despues:metricsAfter,delta:changes,erroresSQL:sqlErrors,
   protegidoAntes:pre,protegidoDespues:protectedAfter,todosTerminados:true,puertoInvocado:portCalls});
  assert.deepEqual(protectedAfter,pre);assert.equal(portCalls,0);assert(settled.every(r=>r.status==='fulfilled'),'Avisos fallidos: conservar y detener');
  assert.equal(sqlErrors.filter(r=>r.clase==='PERMANENTE_PERMISOS').length,0);
  assert.equal(changes.errores[1142]??0,0);assert.equal(changes.errores[1143]??0,0);
  assert.equal(new Set(summary.map(r=>r.id)).size,1);assert.equal(new Set(summary.map(r=>r.outboxId)).size,1);
  const rows=await a.getRepository(e.CheckoutWgPagoRegistro).findBy({external_id:input.externalId});assert.equal(rows.length,1);
  const row=rows[0],outRows=await a.getRepository(e.ErpOutbox).findBy({external_id:input.externalId});assert.equal(outRows.length,1);
  const out=outRows[0],attempt=await a.getRepository(e.CheckoutWgIntento).findOneByOrFail({id:input.intentoId});
  assert.equal(row.id,summary[0].id);assert.equal(row.pedido_id,H.PIN.pedidoId);assert.equal(row.intento_id,input.intentoId);
  assert.equal(row.outbox_id,out.id);assert.equal(row.importe_centavos,'10001');assert.equal(row.conflicto_con,null);
  for(const key of ['operacion','referencia','operacionPreparacion','importeCentavos'])assert.equal(row.evidencia[key],input[key]);
  assert.equal(out.tipo,'COBRO');assert.equal(out.pedido_id,H.PIN.pedidoId);assert.equal(out.accion,'V5_ENVIAR');assert.equal(out.estado,'PENDIENTE');
  assert.equal(out.payload.cuerpo.importe,'100.01');assert.equal(out.payload.cuerpo.operacion,input.operacion);assert.equal(out.payload.evento.referencia,input.referencia);
  assert.equal(row.estado,'PENDIENTE_WG');assert.equal(row.recibido_wg,false);
  assert.equal(attempt.estado,'REVISION');assert.equal(attempt.pago.operacion,input.operacionPreparacion);
  H.evidencia('validacion',{ok:true,avisos:16,pools:2,pagos:1,eventos:1,duplicadosAbsorbidos:15,pedidoId:H.PIN.pedidoId,
   intentoId:input.intentoId,externalId:input.externalId,importeCentavos:'10001',importeWG:'100.01',delta:changes,
   centinelasYResidualIntactos:true,pedidosSinCambios:true,aprobacionAutomatica:false,despachoEjecutado:false,
   servicioFinancieroSinCambios:true,soloGrupo1:true});
  console.log(JSON.stringify({ok:true,grupo:1,avisos:16,pagos:1,eventos:1,duplicados:15,delta:changes}));
 }catch(error){
  H.evidencia('detenido',{modo:mode,...H.clasificar(error),todosTerminados:settled!==null,
   intentoNuevo:input?.intentoId??null,noRepetirAutomaticamente:true,sinLimpieza:true});throw error;
 }finally{
  // No timeout/race ni cierre anticipado: esperar16 ya dreno los 16 avisos.
  await Promise.allSettled(pools.map(ds=>ds.isInitialized?ds.destroy():Promise.resolve()));await root.end();
 }
}
if(require.main===module)main().catch(()=>{console.error(JSON.stringify({ok:false,accion:'CONSERVAR_EVIDENCIAS_Y_DETENER'}));process.exitCode=1;});
