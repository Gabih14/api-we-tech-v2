'use strict';
// Diagnostico efimero: no modifica AppModule ni abre bases/servicios externos.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const compiled=process.argv.includes('--compiled');
const signalTest=process.argv.includes('--signal');
if(signalTest&&process.platform==='win32')throw Error('SIGTERM_TEST_REQUIRES_LINUX');
const compiledArg=process.argv.find(a=>a.startsWith('--compiled-root='));
const compiledRoot=compiledArg?path.resolve(compiledArg.slice('--compiled-root='.length)):path.join(root,'dist');
const loadApp=p=>require(path.join(compiled?path.join(compiledRoot,'src'):path.join(root,'src'),p));
// The HTTP WG worktree may be intentionally excluded from this technical commit.
const loadOptionalApp=p=>fs.existsSync(path.join(compiled?path.join(compiledRoot,'src'):path.join(root,'src'),p+(compiled?'.js':'.ts')))?loadApp(p):{};
if(!process.argv.includes('--child')){
 const {spawnSync}=require('node:child_process');
 const env={};for(const key of ['PATH','Path','SystemRoot','WINDIR','COMSPEC','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA'])if(process.env[key])env[key]=process.env[key];
 Object.assign(env,{APP_ENV:'production',WG_API_ACTIVA:'false',WG_DESPACHO_ACTIVO:'false',WG_LECTURAS_ACTIVAS:'false',WG_PAUSA:'true',WG_CATALOGO_MAYORISTA_AUTORIZADO:'false',CHECKOUT_WG_HTTP_ACTIVO:'false',CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS:'false',ERP_SOLO_LECTURA:'false',TIENDA_MANTENIMIENTO:'false',DB_HOST:'erp-ficticio.invalid',DB_PORT:'3306',DB_USERNAME:'fixture',DB_PASSWORD:'synthetic',DB_NAME:'erp_fixture',BACK_DB_HOST:'back-ficticio.invalid',BACK_DB_PORT:'3306',BACK_DB_USERNAME:'fixture',BACK_DB_PASSWORD:'synthetic',BACK_DB_NAME:'back_fixture',CLERK_SECRET_KEY:'sk_test_'+ 'a'.repeat(32),CLERK_PUBLISHABLE_KEY:'pk_test_'+Buffer.from('sandbox.invalid$').toString('base64'),FRONTEND_URL:'http://localhost:5173',TIENDA_CONTEXTO_SECRET:'synthetic-context-secret-for-off-startup-only',SMTP_HOST:'smtp.invalid',SMTP_PORT:'2525',SMTP_USER:'fixture@example.invalid',SMTP_PASS:'synthetic'});
 env.GOOGLE_API_KEY='synthetic-offline-key';
 if(compiled)env.NODE_PATH=compiledRoot;
 const child=spawnSync(process.execPath,[...(compiled?[]:['-r','ts-node/register/transpile-only','-r','tsconfig-paths/register']),__filename,'--child',...(compiled?['--compiled','--compiled-root='+compiledRoot]:[]),...(signalTest?['--signal']:[])],{cwd:root,env,encoding:'utf8',timeout:60000});
 const marker='WG_OFF_REPORT:';const ix=child.stdout.lastIndexOf(marker);
 const report={status:child.status,signal:child.signal,error:child.error?.code??null,resultado:ix>=0?JSON.parse(child.stdout.slice(ix+marker.length).trim()):null,stderr:child.stderr};
 console.log(JSON.stringify(report));process.exitCode=(child.status===0||(signalTest&&child.signal==='SIGTERM'))&&report.resultado?.ok===true?0:1;
}else{
 let app;const sources=[],destroyed=[],sql=[],outbound=[],wgCalls=[];let base=null,step='imports',signalReport=null;
 const net=require('node:net'),originalConnect=net.Socket.prototype.connect;
 net.Socket.prototype.connect=function(...args){let o=args[0];if(Array.isArray(o))o=o[0];const host=typeof o==='object'?o.host??o.hostname:args[1];if(host==='127.0.0.1'||host==='localhost')return originalConnect.apply(this,args);outbound.push('socket');throw Error('RED_EXTERNA_PROHIBIDA');};
 const originalFetch=global.fetch;global.fetch=(url,options)=>{if(!base||!String(url).startsWith(base+'/')){outbound.push('fetch');throw Error('FETCH_EXTERNO_PROHIBIDO');}return originalFetch(url,options);};
 const orm=require('typeorm');
 orm.DataSource.prototype.initialize=async function(){await this.buildMetadatas();this.isInitialized=true;sources.push({nombre:this.name,synchronize:this.options.synchronize,migrationsRun:this.options.migrationsRun??false,entidades:this.entityMetadatas.map(m=>m.tableName).sort()});return this;};
 orm.DataSource.prototype.destroy=async function(){this.isInitialized=false;destroyed.push(this.name);if(signalReport&&destroyed.length===sources.length)process.stdout.write('WG_OFF_REPORT:'+JSON.stringify({...signalReport,destroyed}));};
 orm.DataSource.prototype.query=async function(){sql.push('query');throw Error('SQL_PROHIBIDO');};
 const originalRunner=orm.DataSource.prototype.createQueryRunner;
 orm.DataSource.prototype.createQueryRunner=function(...args){const r=originalRunner.apply(this,args);r.query=async()=>{sql.push('runner.query');throw Error('SQL_PROHIBIDO');};return r;};
 const {ConfigModule,ConfigService}=require('@nestjs/config'),originalRoot=ConfigModule.forRoot;
 ConfigModule.forRoot=function(options){return originalRoot.call(this,{...options,ignoreEnvFile:true});};
 const {ScheduleModule}=require('@nestjs/schedule'),originalSchedule=ScheduleModule.forRoot;
 ScheduleModule.forRoot=function(options){return originalSchedule.call(this,{...options,cronJobs:false,intervals:false,timeouts:false});};
 const {WgApiClient}=loadApp('erp/wg/wg-api.client');
 for(const method of ['crearPedido','registrarCobro','identidad','consultarPedido','leerItem','leerItems'])if(WgApiClient.prototype[method])WgApiClient.prototype[method]=async()=>{wgCalls.push(method);throw Error('WG_PROHIBIDO');};
 const {NestFactory,Reflector}=require('@nestjs/core'),{AppModule}=loadApp('app.module');
 const {ApiTokenGuard}=loadApp('common/guards/api-token.guard'),{HttpErrorFilter}=loadApp('common/filters/http-exception.filter');
 const {ErpOutboxWorker}=loadApp('erp/outbox/erp-outbox.worker');
 const {CheckoutWgHttpService}=loadOptionalApp('erp/checkout-wg/checkout-wg-http.service');
 const {CheckoutWgFinancieroService}=loadApp('erp/checkout-wg/checkout-wg-financiero.service');
 const {CheckoutWgIntentoService}=loadApp('erp/checkout-wg/checkout-wg-intento.service');
 const {CheckoutWgReservaService}=loadApp('erp/checkout-wg/checkout-wg-reserva.service');
 const {CheckoutWgPagoService}=loadApp('erp/checkout-wg/checkout-wg-pago.service');
 const {AdaptadorERP}=loadApp('erp/adaptador-erp');
 const {NgErpOperations}=loadApp('erp/ng-erp-operations');
 const {ErpResolver}=loadApp('erp/erp-resolver.service');
 (async()=>{
  step='create';app=await NestFactory.create(AppModule,{logger:false,abortOnError:false});
  app.useGlobalGuards(new ApiTokenGuard(app.get(Reflector),app.get(ConfigService)));app.useGlobalFilters(new HttpErrorFilter());
  app.enableShutdownHooks();step='listen';await app.listen(0,'127.0.0.1');base='http://127.0.0.1:'+app.getHttpServer().address().port;
  const request=async(p,body,auth={})=>{const r=await fetch(base+p,{method:'POST',headers:{'Content-Type':'application/json',Origin:'http://localhost:5173',...auth},body:JSON.stringify(body)});return{status:r.status,body:await r.json(),headers:r.headers};};
  step='routes';const ctx=await request('/tienda/contexto',{});assert.equal(ctx.status,201);const auth={Cookie:ctx.headers.get('set-cookie').split(';')[0],'X-Tienda-CSRF':ctx.body.csrfToken};
  const results=[];
  for(const route of ['/checkout-wg/v1/intentos','/checkout-wg/v1/intentos/00000000-0000-4000-8000-000000000001/conciliar-reserva']){
   const r=await request(route,{},auth);assert.equal(r.status,404);results.push({ruta:route,http:r.status});
  }
  const quote=await request('/checkout-wg/v1/cotizaciones',{version:1,productos:[{sku:'FICTICIO',cantidad:1}],medio:'online',factura:'X',documento:{tipo:'DNI',numero:'30111222'},entrega:{modo:'pickup'}},auth);
  assert.equal(quote.status,503);assert.equal(quote.body.code,'WG_CATALOGO_NO_ACTIVO');results.push({ruta:'/checkout-wg/v1/cotizaciones',http:quote.status,code:quote.body.code});
  const absent=[];for(const type of [CheckoutWgHttpService,CheckoutWgFinancieroService,CheckoutWgIntentoService,CheckoutWgReservaService,CheckoutWgPagoService].filter(Boolean)){let found=false;try{found=!!app.get(type,{strict:false});}catch{}assert.equal(found,false);absent.push(type.name);}
  assert.equal(app.get(AdaptadorERP),app.get(NgErpOperations));assert.equal(app.get(ErpResolver).caminoPedidoNuevo(),'NG');
  const worker=app.get(ErpOutboxWorker);await worker.ejecutar();
  assert.equal(sql.length,0);assert.equal(outbound.length,0);assert.equal(wgCalls.length,0);
  for(const s of sources){assert.equal(s.synchronize,false);assert.equal(s.migrationsRun,false);for(const table of ['checkout_wg_intento','checkout_wg_pago','pedido_wg_proyeccion'])assert(!s.entidades.includes(table));}
  if(signalTest){step='signal';signalReport={ok:true,arranqueOk:true,signalTest:true,dependenciasMySQLSimuladas:true,cronDeshabilitadoSoloEnHarness:true,sources,rutas:results,sql:sql.length,llamadasWG:wgCalls.length,llamadasExternas:outbound.length};process.kill(process.pid,'SIGTERM');return;}
  step='close';let shutdownError=null;try{await app.close();assert.deepEqual([...destroyed].sort(),['back','default']);}catch(e){shutdownError={tipo:e.constructor.name,error:e.message};}app=null;
  process.stdout.write('WG_OFF_REPORT:'+JSON.stringify({ok:shutdownError===null,arranqueOk:true,shutdownError,appModuleInicializado:true,dependenciasMySQLSimuladas:true,cronDeshabilitadoSoloEnHarness:true,dotenvNoLeido:true,sources,rutas:results,serviciosAusentes:absent,sql:sql.length,llamadasWG:wgCalls.length,llamadasExternas:outbound.length,camino:'NG',workerWGInactivo:true}),()=>process.exit(0));
 })().catch(async e=>{try{if(app)await app.close();}catch{}process.stdout.write('WG_OFF_REPORT:'+JSON.stringify({ok:false,step,tipo:e.constructor.name,error:e.message,stack:e.stack.split('\n').slice(1,8),sources,sql:sql.length,llamadasWG:wgCalls.length,llamadasExternas:outbound.length}),()=>process.exit(1));});
}
