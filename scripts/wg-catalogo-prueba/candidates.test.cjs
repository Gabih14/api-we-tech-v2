const test=require('node:test');const assert=require('node:assert/strict');const {collect,project}=require('./candidates.cjs');
const who={nombre:'tienda-prueba',origen:'tienda',empresa:'principal',permisos:['catalogo']};
const item=(id='TEST')=>({id,padre:null,descripcion:'Prueba con acento: caf\u00e9',visible:true,esPadre:false,discontinuado:false,disponibleWeb:0,grupo:null,fotos:1,
 precios:{MINORISTA:{precio:'123.4567',moneda:'PES',ivainc:false,alicuota:'21.00'}}});
const page=(items,total=items.length,pagina=1)=>({items,total,pagina,porPagina:200});
test('confirma PRUEBA antes de paginar y conserva texto y datos comerciales sin secretos',async()=>{
 const calls=[];const value=await collect(async route=>{calls.push(route);return calls.length===1?who:page([{...item(),token:'synthetic-secret',cliente:'private'}]);});
 assert.equal(calls[0],'/api/servicio/yo');assert.equal(calls[1],'/api/servicio/items?lista=MINORISTA&pagina=1&porPagina=200');
 assert.equal(value.candidates[0].nombre,'Prueba con acento: caf\u00e9');assert.equal(value.candidates[0].precio.precio,'123.4567');
 assert.equal(value.fieldShapes.token[0],'string');assert.ok(!JSON.stringify(value).includes('synthetic-secret'));assert.equal(value.candidates[0].campos.subgrupo.estado,'ausente');
});
test('identidad REAL o sin permiso detiene la lectura antes de items',async()=>{
 for(const identity of [{...who,nombre:'tienda-real'},{...who,permisos:[]}]){let gets=0;await assert.rejects(collect(async()=>{gets++;return identity;}));assert.equal(gets,1);}
});
test('paginacion completa 201 SKU, sin desde y sin consultas por SKU',async()=>{
 const calls=[];const r=await collect(async route=>{calls.push(route);return calls.length===1?who:calls.length===2?page(Array.from({length:200},(_,i)=>item('TEST-'+i)),201):page([item('TEST-201')],201,2);});
 assert.equal(r.candidates.length,201);assert.equal(calls.length,3);assert.ok(!calls.join().includes('desde'));
});
test('rechaza duplicados, total cambiante y paginas parciales',async()=>{
 for(const body of [page([item(),item()]),page([item()],201),{...page([]),porPagina:500}]){let n=0;await assert.rejects(collect(async()=>++n===1?who:body));}
});
test('HTTP o fallo de ultima pagina no produce resultados parciales',async()=>{
 let n=0;await assert.rejects(collect(async()=>{n++;if(n===1)return who;if(n===2)return page(Array.from({length:200},(_,i)=>item('TEST-'+i)),201);throw Error('503');}));assert.equal(n,3);
});
test('no confunde fotos con URL ni ausencia de peso con cero',()=>{const p=project(item());assert.equal(p.campos.fotos.valor,1);assert.deepEqual(p.peso,{estado:'NO_CONFIRMADO'});assert.equal(p.precio.fiscal.vigencia.estado,'ausente');});
test('rechaza disponibleWeb ausente o invalido y precios numericos',()=>{for(const patch of [{disponibleWeb:undefined},{disponibleWeb:-1},{precios:{MINORISTA:{precio:123.45,moneda:'PES'}}}])assert.throws(()=>project({...item(),...patch}));});
