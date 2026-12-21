'use strict';
// Current V3/V4/V5 code, real InnoDB, synthetic catalogue/reservation/Nave only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const C=require('./common.cjs'),snapshot=require('./snapshot.cjs');
const load=p=>require(path.join(C.ROOT,'dist/src',p));
async function main(){
 C.autorizar('PROBAR_WG_V4_V5');const c=C.perfil(false),admin=C.perfil(true);
 const root=await require('mysql2/promise').createConnection(C.opciones(admin)),q=async(s,p)=>(await root.query(s,p))[0];
 const e=require('../v5-financiero-mysql/common.cjs').entidades(),pools=[],cases=[];
 const {CheckoutWgIntentoService}=load('erp/checkout-wg/checkout-wg-intento.service');
 const {CheckoutWgReservaService}=load('erp/checkout-wg/checkout-wg-reserva.service');
 const {CheckoutWgHttpService}=load('erp/checkout-wg/checkout-wg-http.service');
 const {CheckoutWgPagoService}=load('erp/checkout-wg/checkout-wg-pago.service');
 const {CheckoutWgV3Service}=load('erp/checkout-wg-v3/checkout-wg-v3.service');
 const {AdaptadorVerificacionNaveSandbox}=load('erp/checkout-wg/nave-sandbox.adapter');
 const {CheckoutWgNaveVerificacionService}=load('erp/checkout-wg/nave-verificacion.service');
 const {ConfigService}=require('@nestjs/config');
 const owner='fixture-joint-owner',sqlErrors=[];let current='setup';
 const create=async()=>{
  const ds=new e.orm.DataSource({type:'mysql',...C.opciones(c),username:c.user,entities:e.lista,
   synchronize:false,migrationsRun:false,logging:false,extra:{connectionLimit:8,decimalNumbers:false}});
  await ds.initialize();pools.push(ds);await C.identidad((s,p)=>ds.query(s,p),c);
  const factory=ds.createQueryRunner.bind(ds);ds.createQueryRunner=(...args)=>{const r=factory(...args),query=r.query.bind(r);
   r.query=async(...params)=>{assert(!/^\s*(ALTER|CREATE|DROP|TRUNCATE|GRANT|DELETE)\b/i.test(String(params[0])),'No DDL/delete during exercise');
    try{return await query(...params);}catch(err){sqlErrors.push({case:current,errno:err.errno??null,code:err.code??null});throw err;}};return r;};return ds;
 };
 const run=async(name,work)=>{current=name;const t=Date.now();await work();cases.push({case:name,ok:true,ms:Date.now()-t});};
 try{
  const identity=await C.identidad(q,admin),before=await snapshot(q,true),a=await create(),b=await create();
  let price='100.0100';const catalogue={esWg:()=>true,leer:async()=>[{grupo:'REPUESTOS',variantes:[{id:'SKU-FICTICIO',idPadre:null,
   disponibilidadConfirmada:true,comercialWg:{descripcion:'Producto ficticio. Peso neto: 1 kg',visible:true,esPadre:false,
    discontinuado:false,disponibleWeb:100,precios:{MINORISTA:{precio:price,moneda:'PES',fiscal:{alicuota:{estado:'valido',valor:'21.00'}}}}}}]}]};
  const quote=new CheckoutWgV3Service(catalogue,{}, {},{}, {},{});
  const intents=[new CheckoutWgIntentoService(a),new CheckoutWgIntentoService(b)];
  const requests=new Map(),responses=new Map();let altas=0,preparaciones=0;
  const wg={habilitado:true,autorizar:async()=>{},reservar:async alta=>{altas++;return responses.get(alta.externalId)??reserved(alta.externalId);},consultar:async id=>reserved(id)};
  function reserved(id){return{status:200,cuerpo:{pedido:{id:7,origen:'tienda',externalId:id},estado:'reservado',reservaMinutos:15,reservaVence:new Date(Date.now()+900000).toISOString()}};}
  const config=new ConfigService({APP_ENV:'test',CHECKOUT_WG_HTTP_ACTIVO:'true',ERP_SOLO_LECTURA:'true',TIENDA_MANTENIMIENTO:'false',WG_API_ACTIVA:'false',WG_DESPACHO_ACTIVO:'false'});
  const bridges=intents.map(i=>new CheckoutWgHttpService(new CheckoutWgReservaService(quote,i,wg),i,config));
  const preparation={habilitado:true,preparar:async s=>{preparaciones++;const ref='request-fixture-'+randomUUID();requests.set(s.externalId,ref);return{tipo:'PREPARADO',referencia:ref};},consultar:async s=>({tipo:'PREPARADO',referencia:requests.get(s.externalId)})};
  const financial=intents.map((_,i)=>new e.CheckoutWgFinancieroService(i?a:b,{habilitado:false}));
  const payments=intents.map((intent,i)=>new CheckoutWgPagoService(intent,preparation,financial[i]));
  const input=medio=>({version:1,productos:[{sku:'SKU-FICTICIO',cantidad:1}],medio,factura:'B',documento:{tipo:'DNI',numero:'30111222'},entrega:{modo:'pickup'}});
  async function budget(medio='online'){
   const solicitud=input(medio),cotizacion=await quote.quote(solicitud,owner);
   return{version:2,cotizacionId:cotizacion.cotizacionId,solicitud,cliente:{razonSocial:'COMPRADOR FICTICIO',email:'fixture@example.invalid',condicionIva:'CF'}};
  }
  async function checkout(medio='online'){
   const body=await budget(medio),v=await bridges[0].confirmar(owner,'test-joint-'+randomUUID(),body);
   assert(v.pedidoId>0);await payments[0].preparar(owner,v.intentoId);return v;
  }
  const count=async id=>{const [r]=await q('SELECT (SELECT COUNT(*) FROM checkout_wg_pago WHERE external_id=?) pagos,(SELECT COUNT(*) FROM erp_outbox WHERE external_id=?) eventos',[id,id]);return{pagos:Number(r.pagos),eventos:Number(r.eventos)};};
  function verifier(view,index=0){
   const aviso={intentoId:view.intentoId,solicitudId:requests.get(view.externalId),pagoId:'payment-fixture-'+randomUUID()};
   const port={contratoConfirmado:true,comercioId:'comercio-fixture',posId:'pos-fixture',autenticarNotificacion:async()=>aviso,
    consultarPago:async()=>({pagoId:aviso.pagoId,solicitudId:aviso.solicitudId,externalId:view.externalId,comercioId:'comercio-fixture',posId:'pos-fixture',
     estado:'APROBADO',importeCentavos:view.totalCentavos,moneda:'ARS',tarjeta:'credito'})};
   const service=new CheckoutWgNaveVerificacionService(index?b:a,payments[index],new AdaptadorVerificacionNaveSandbox(port));
   return{aviso,port,service};
  }
  let principal;
  await run('V3-V4-reserva-pedido-concurrente',async()=>{
   const body=await budget(),key='test-joint-'+randomUUID();
   const replies=await Promise.allSettled(Array.from({length:16},(_,i)=>bridges[i%2].confirmar(owner,key,body)));
   C.evidencia('concurrencia-reserva',{resultados:replies.map(r=>r.status==='fulfilled'?{ok:true,...r.value}:{ok:false,code:r.reason?.code??r.reason?.getResponse?.()?.code??'ERROR',status:r.reason?.getStatus?.()??null})});
   assert(replies.every(r=>r.status==='fulfilled'));principal=await bridges[0].confirmar(owner,key,body);
   assert.equal(altas,1);assert.equal(new Set(replies.map(r=>r.value.intentoId)).size,1);
   const [pedido]=await q('SELECT total,total_wg_centavos,erp_camino FROM pedido WHERE id=?',[principal.pedidoId]);
   assert.equal(pedido.total,null);assert.equal(pedido.total_wg_centavos,principal.totalCentavos);assert.equal(pedido.erp_camino,'WG');
  });
  await run('preparacion-durable-concurrente',async()=>{
   const replies=await Promise.allSettled(Array.from({length:12},(_,i)=>payments[i%2].preparar(owner,principal.intentoId)));
   assert(replies.every(r=>r.status==='fulfilled'));assert.equal(preparaciones,1);
  });
  await run('Nave-verificado-V5-concurrente-dos-pools',async()=>{
   const one=verifier(principal),two=verifier(principal,1);two.port.autenticarNotificacion=one.port.autenticarNotificacion;two.port.consultarPago=one.port.consultarPago;
   const replies=await Promise.allSettled(Array.from({length:16},(_,i)=>(i%2?two:one).service.procesarNotificacion({status:'APPROVED'},{})));
   C.evidencia('concurrencia-financiera',{resultados:replies.map(r=>r.status==='fulfilled'?{ok:true,...r.value}:{ok:false,code:r.reason?.getResponse?.()?.code??'ERROR'})});
   assert(replies.every(r=>r.status==='fulfilled'&&r.value.ack&&r.value.estado==='VERIFICADO'));assert.deepEqual(await count(principal.externalId),{pagos:1,eventos:1});
   const [p]=await q('SELECT p.importe_centavos,p.pedido_id,p.intento_id,i.pedido_id vinculo FROM checkout_wg_pago p JOIN checkout_wg_intento i ON i.id=p.intento_id WHERE p.external_id=?',[principal.externalId]);
   assert.equal(p.importe_centavos,principal.totalCentavos);assert.equal(p.pedido_id,principal.pedidoId);assert.equal(p.vinculo,p.pedido_id);
   const [financialRow]=await q('SELECT estado,evidencia FROM checkout_wg_pago WHERE external_id=?',[principal.externalId]);
   assert.equal(financialRow.estado,'PENDIENTE_WG');const evidence=typeof financialRow.evidencia==='string'?JSON.parse(financialRow.evidencia):financialRow.evidencia;assert.equal(evidence.operacion.length,64);
   const [event]=await q('SELECT estado,payload FROM erp_outbox WHERE external_id=?',[principal.externalId]);assert.equal(event.estado,'PENDIENTE');
   const payload=typeof event.payload==='string'?JSON.parse(event.payload):event.payload;assert(payload.cuerpo);assert.equal(payload.cuerpo.operacion,evidence.operacion);
  });
  await run('notificacion-pendiente-despues-de-aprobada-no-degrada',async()=>{
   const v=await checkout(),p=verifier(v);await p.service.procesarNotificacion({},{});const response=await p.port.consultarPago();
   p.port.consultarPago=async()=>({...response,estado:'PENDIENTE'});assert((await p.service.procesarNotificacion({},{})).ack);
   assert.deepEqual(await count(v.externalId),{pagos:1,eventos:1});
  });
  await run('consulta-incierta-durable-y-recuperada-sin-nueva-reserva',async()=>{
   const v=await checkout(),p=verifier(v),normal=p.port.consultarPago,n=altas;p.port.consultarPago=async()=>{throw Error('TIMEOUT_SIMULADO');};
   assert.equal((await p.service.procesarNotificacion({},{})).ack,false);assert.deepEqual(await count(v.externalId),{pagos:0,eventos:0});
   const row=await a.getRepository(e.CheckoutWgIntento).findOneByOrFail({id:v.intentoId});assert.equal(Object.values(row.pago.verificacionesNave)[0].estado,'INCIERTO');
   p.port.consultarPago=normal;assert((await p.service.reconciliar(owner,v.intentoId,p.aviso.pagoId)).ack);assert.equal(altas,n);
  });
  await run('importe-distinto-preserva-fondos-en-revision',async()=>{
   const v=await checkout(),p=verifier(v),r=await p.port.consultarPago();p.port.consultarPago=async()=>({...r,importeCentavos:'9999'});
   const result=await p.service.procesarNotificacion({},{});assert(result.ack);assert.equal(result.estado,'REVISION');
   const [row]=await q('SELECT importe_centavos,estado,ultimo_motivo FROM checkout_wg_pago WHERE external_id=?',[v.externalId]);assert.equal(row.importe_centavos,'9999');assert.equal(row.estado,'REVISION');assert.equal(row.ultimo_motivo,'importe_verificado_distinto_de_cotizacion');
   const [out]=await q('SELECT estado FROM erp_outbox WHERE external_id=?',[v.externalId]);assert.equal(out.estado,'REVISION');
  });
  await run('pago-tardio-sin-nueva-reserva-ni-aprobacion',async()=>{
   const v=await checkout(),row=await a.getRepository(e.CheckoutWgIntento).findOneByOrFail({id:v.intentoId});row.reserva.venceEnMs='1';await a.manager.save(e.CheckoutWgIntento,row);
   const n=altas;assert((await verifier(v).service.procesarNotificacion({},{})).ack);assert.equal(altas,n);
   const [p]=await q('SELECT evidencia FROM checkout_wg_pago WHERE external_id=?',[v.externalId]);const evidence=typeof p.evidencia==='string'?JSON.parse(p.evidencia):p.evidencia;assert.equal(evidence.fueraDeTermino,true);
  });
  await run('comercio-ajeno-no-genera-cobro',async()=>{
   const v=await checkout(),p=verifier(v),r=await p.port.consultarPago();p.port.consultarPago=async()=>({...r,comercioId:'OTRO'});
   assert.equal((await p.service.procesarNotificacion({},{})).ack,false);assert.deepEqual(await count(v.externalId),{pagos:0,eventos:0});
  });
  await run('titularidad-sin-fallback-a-NG',async()=>{
   await assert.rejects(bridges[0].vista('otro-owner',principal.intentoId),err=>err.getStatus?.()===404);
   await assert.rejects(payments[0].preparar('otro-owner',principal.intentoId),err=>err.getStatus?.()===404);
   const p=verifier(principal);p.port.autenticarNotificacion=async()=>({...p.aviso,intentoId:'00000000-0000-4000-8000-000000000001'});
   await assert.rejects(p.service.procesarNotificacion({},{}),err=>err.getStatus?.()===404);
  });
  await run('reserva-vencida-no-prepara-pago',async()=>{
   const body=await budget(),id='test-'+body.cotizacionId.replaceAll('-','');responses.set(id,{...reserved(id),cuerpo:{...reserved(id).cuerpo,reservaVence:'2020-01-01T00:00:00Z'}});
   const v=await bridges[0].confirmar(owner,'test-joint-'+randomUUID(),body);assert.equal(v.pedidoId,null);const calls=preparaciones;
   await assert.rejects(payments[0].preparar(owner,v.intentoId),err=>err.getStatus?.()===409);assert.equal(preparaciones,calls);
  });
  await run('reserva-incierta-solo-consulta-mismo-externalId',async()=>{
   const body=await budget(),id='test-'+body.cotizacionId.replaceAll('-','');responses.set(id,{});const n=altas;
   const v=await bridges[0].confirmar(owner,'test-joint-'+randomUUID(),body);assert.equal(v.pedidoId,null);
   const recovered=await bridges[0].conciliar(owner,v.intentoId);assert(recovered.pedidoId>0);assert.equal(altas,n+1);assert.equal(recovered.externalId,id);
  });
  await run('transferencia-V4-V5-con-verificador-ficticio-separado',async()=>{
   const v=await checkout('transfer'),row=await a.getRepository(e.CheckoutWgIntento).findOneByOrFail({id:v.intentoId});
   await payments[0].registrarVerificado({intentoId:v.intentoId,externalId:v.externalId,medio:'TRANSFERENCIA',operacion:'test-transfer-'+randomUUID(),referencia:'test-ref-'+randomUUID(),importeCentavos:v.totalCentavos,moneda:'ARS',operacionPreparacion:row.pago.operacion,acreditado:true,identidadVerificada:true});
   assert.deepEqual(await count(v.externalId),{pagos:1,eventos:1});
  });
  await run('NG-conserva-total-y-rechaza-representacion-WG-en-rollback',async()=>{
   const runner=a.createQueryRunner();await runner.connect();await runner.startTransaction();try{
    await runner.query('UPDATE pedido SET total=124 WHERE id=1');assert.equal((await runner.query('SELECT total FROM pedido WHERE id=1'))[0].total,124);
    await assert.rejects(runner.query('UPDATE pedido SET total=NULL WHERE id=1'),err=>err.errno===3819);
   }finally{await runner.rollbackTransaction();await runner.release();}
  });
  assert.deepEqual(await snapshot(q,true),before);const [approved]=await q("SELECT COUNT(*) n FROM pedido WHERE estado LIKE 'APROBADO%'");assert.equal(Number(approved.n),0);
  const [orphans]=await q("SELECT COUNT(*) n FROM checkout_wg_pago p LEFT JOIN erp_outbox o ON o.id=p.outbox_id WHERE p.external_id LIKE 'test-%' AND p.external_id<>'test-v5-centinela' AND o.id IS NULL");assert.equal(Number(orphans.n),0);
  C.evidencia('resultados',{ok:true,identity,casos:cases,sqlErrors,centinelasIntactos:true,aprobaciones:0,huerfanos:0,proveedoresReales:false,metadataActual:true});
  console.log(JSON.stringify({ok:true,casos:cases.length,centinelasIntactos:true,proveedoresReales:false}));
 }catch(error){C.evidencia('fallo',{case:current,casos:cases,sqlErrors,code:error.code??null,tipo:error.constructor.name});throw error;}
 finally{await Promise.allSettled(pools.map(p=>p.isInitialized?p.destroy():undefined));await root.end();}
}
if(require.main===module)main().catch(()=>{console.error('ENSAYO_CONJUNTO_DETENIDO_CONSERVAR_EVIDENCIAS');process.exitCode=1;});
