// Manual GET-only collector. Importing this module never opens a connection.
const fs = require('node:fs');
const https = require('node:https');
const { createHash } = require('node:crypto');
const safety = require('./safety.cjs');
const ORIGIN = 'https://192.168.10.50:8443';
const shape = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
const fields = ['grupo','subgrupo','familia','rubro','grupoWeb','grupoWebHeredado','unidad','barcode','factorCaja','usaSeries','fotos','modificado'];
function project(item) {
  if(!item || typeof item.id !== 'string' || !item.id.trim() || item.id !== item.id.trim() || item.id.length>256 ||
    !(item.padre === null || (typeof item.padre === 'string' && item.padre.length <= 256 && item.padre.trim() && item.padre === item.padre.trim())) ||
    !['visible','esPadre','discontinuado'].every(k=>typeof item[k]==='boolean') ||
    !(item.descripcion==null || typeof item.descripcion==='string') ||
    !((typeof item.disponibleWeb==='number' && Number.isFinite(item.disponibleWeb)) ||
      (typeof item.disponibleWeb==='string' && /^\d+(?:\.\d{1,6})?$/.test(item.disponibleWeb))) ||
    Number(item.disponibleWeb)<0 || Number(item.disponibleWeb)>Number.MAX_SAFE_INTEGER) throw Error('Contrato');
  const source=item.precios?.MINORISTA;
  if(source!=null && (typeof source.precio!=='string' || !/^(?:0|[1-9]\d{0,29})(?:\.\d{1,4})?$/.test(source.precio) || typeof source.moneda!=='string' || !source.moneda.trim()))throw Error('Precio');
  const keep = (object, key) => {
    if(!Object.hasOwn(object,key))return {estado:'ausente'};
    const value=object[key];
    if(value===null)return {estado:'nulo'};
    if(key==='grupoWeb' && value && typeof value==='object' && typeof value.id==='string' && typeof value.nombre==='string')return {estado:'observado',valor:{id:value.id,nombre:value.nombre}};
    return ['string','boolean','number'].includes(typeof value) ? {estado:'observado',tipo:shape(value),valor:value} : {estado:'tipo_pendiente',tipo:shape(value)};
  };
  return {sku:item.id,nombre:item.descripcion??null,padre:item.padre,esPadre:item.esPadre,visible:item.visible,
    discontinuado:item.discontinuado,disponibleWeb:item.disponibleWeb,
    campos:Object.fromEntries(fields.map(k=>[k,keep(item,k)])),
    precio:source?{precio:source.precio,moneda:source.moneda,fiscal:Object.fromEntries(['ivainc','alicuota','vigencia'].map(k=>[k,keep(source,k)]))}:null,
    peso:{estado:'NO_CONFIRMADO'},casos:[],aprobacion:'PENDIENTE'};
}
async function collect(get, now = () => new Date().toISOString()) {
  const startedAt=now(); safety.assertWho(await get('/api/servicio/yo'));
  const candidates=[],ids=new Set(),shapes=Object.create(null);let total,pages=0,complete=false;
  for(let page=1;page<=50;page++){
    const body=await get('/api/servicio/items?lista=MINORISTA&pagina='+page+'&porPagina=200');
    if(!body || !Number.isSafeInteger(body.total)||body.total<0||body.total>10000||body.pagina!==page||body.porPagina!==200||!Array.isArray(body.items)||body.items.length>200||(total!==undefined&&total!==body.total))throw Error('Pagina');
    total=body.total;pages++;
    for(const raw of body.items){const row=project(raw);if(ids.has(row.sku))throw Error('SKU duplicado');ids.add(row.sku);candidates.push(row);
      for(const [key,value] of Object.entries(raw)) {if(key.length>128)continue;shapes[key]??=new Set();shapes[key].add(shape(value));}
    }
    if(candidates.length===total){complete=true;break;}
    if(candidates.length>total||body.items.length<200)throw Error('Incompleto');
  }
  if(!complete)throw Error('Limite');
  return {fuente:'WG_PRUEBA_MINORISTA',startedAt,finishedAt:now(),identityVerified:true,completePagination:true,total,pages,
    fieldShapes:Object.fromEntries(Object.entries(shapes).map(([key,types])=>[key,[...types].sort()])),candidates};
}
async function main() {
  if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0' || process.env.NODE_EXTRA_CA_CERTS || process.env.NODE_OPTIONS)throw Error('TLS no conforme');
  if(fs.existsSync('/evidence/candidatos.json')||fs.existsSync('/evidence/candidatos.sha256'))throw Error('Destino no vacio');
  const env={CATALOGO_CONFIRMACION_FILE:'/run/private/confirmacion.json',WG_API_TOKEN_FILE:'/run/private/wg-token.txt'};
  const attestation=safety.readAttestation(env);const ca=fs.readFileSync('/run/private/ca-local.crt');const token=safety.readSecret(env,'WG_API_TOKEN');let count=0;
  const get=async route=>{
    const url=new URL(route,ORIGIN);
    if(url.origin!==ORIGIN || !['/api/servicio/yo','/api/servicio/items'].includes(url.pathname)||++count>51)throw Error('Fuera de alcance');
    safety.assertAttestation(attestation,Date.now());await new Promise(r=>setTimeout(r,200));safety.assertAttestation(attestation,Date.now());
    return new Promise((resolve,reject)=>{
      const req=https.request(url,{method:'GET',ca,rejectUnauthorized:true,headers:{'X-Wetech-Service-Token':token}},res=>{
        if(res.statusCode!==200){res.destroy();reject(Error('HTTP'));return;}const chunks=[];let bytes=0;
        res.on('data',c=>{bytes+=c.length;if(bytes>16*1024*1024)res.destroy(Error('Limite'));else chunks.push(c);});res.on('error',reject);
        res.on('end',()=>{try{const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));if(text.includes(token))throw Error('No publicable');resolve(JSON.parse(text));}catch{reject(Error('JSON'));}});
      });req.setTimeout(5000,()=>req.destroy(Error('Timeout')));req.on('error',reject);req.end();
    });
  };
  const report=await collect(get);const text=JSON.stringify(report,null,2);if(text.includes(token))throw Error('No publicable');
  fs.writeFileSync('/evidence/candidatos.json',text,{mode:0o600,flag:'wx'});
  fs.writeFileSync('/evidence/candidatos.sha256',createHash('sha256').update(text).digest('hex')+'  candidatos.json\n',{mode:0o600,flag:'wx'});
  console.log('Lectura completa; candidatos y SHA256 privados. Requiere revision humana.');
}
if(require.main===module)main().catch(()=>{console.error('Lectura incompleta. Revisar identidad, CA, permisos o contrato; sin reintentos ni evidencias parciales validas.');process.exitCode=1;});
module.exports={collect,project};
