const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./fixtures.cjs');
function blocked(f) {
  const result=f.run();assert.notEqual(result.status,0);
  assert.equal(fs.existsSync(f.out),false);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/Operacion offline bloqueada/);
  assert.doesNotMatch(result.stderr,/TEST-RED|Marca sint/);
}
test('compila cohorte comercial, conserva NULL/vacio/acentos e imagen aprobada',()=>{
  const f=fixture(),result=f.run();assert.equal(result.status,0,result.stderr);
  const sql=fs.readFileSync(path.join(f.out,'20_data.approved.sql'),'utf8');
  assert.match(sql,/START TRANSACTION/);assert.match(sql,/COMMIT;/);
  assert.match(sql,/CONVERT\(UNHEX\(''\) USING utf8mb4\)/);
  const tables=[...sql.matchAll(/INSERT INTO ([\w.]+)/g)].map(m=>m[1]);
  assert.equal(tables.length,20);
  assert(tables.every(t=>/^(mdz3dstore_test\.stk_(familia|item|atributo|atributo_nodo|atributo_color_hex)|we_tech_back_test\.(colors|color_groups))$/.test(t)));
  assert.equal(fs.existsSync(path.join(f.out,'manifest.json')),true);
});
test('prepare solo genera SQL de lectura y review no genera INSERT',()=>{
  const f=fixture();assert.equal(f.run('prepare').status,0);
  const sql=fs.readFileSync(path.join(f.out,'export-erp.sql'),'utf8');
  assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|CREATE|DROP|LOCK TABLES)\b/);
  assert.match(sql,/__count__/);assert.match(sql,/__end__/);
  const r=fixture();assert.equal(r.run('review').status,0);
  assert.equal(fs.existsSync(path.join(r.out,'20_data.approved.sql')),false);
});
for(const [name,change] of [
  ['sin autorizacion',f=>{f.p.exportApproved=false;f.save();}],
  ['sin revision comercial',f=>{f.p.commercialTextReviewedNoPersonalData=false;f.save();}],
  ['SKU SQL injection',f=>{f.p.skus[0]="x'); DROP TABLE z;--";f.save();}],
  ['SKU no textual',f=>{f.p.skus[0]=123;f.save();}],
  ['clase duplicada',f=>{f.p.attributeClasses.push('Marca');f.save();}],
  ['imagen con token',f=>{f.p.images['TEST-RED']+='?token=privado';f.save();}],
  ['imagen en host no aprobado',f=>{f.p.images['TEST-RED']='https://otro.invalid/foto';f.save();}],
  ['imagen de otro SKU',f=>{f.p.images.OTRO='https://images.example.invalid/foto';f.save();}],
  ['duplicado PK',f=>{f.data.stk_item.push(f.data.stk_item[0]);f.save();}],
  ['familia faltante',f=>{f.data.stk_familia=[];f.save();}],
  ['padre faltante',f=>{f.data.stk_item.shift();f.save();}],
  ['atributo faltante',f=>{f.data.stk_atributo.shift();f.save();}],
  ['grupo color faltante',f=>{f.data.color_groups=[];f.save();}],
  ['puente duplicado',f=>{f.data.colors.push(['3','RED','1','1','0']);f.save();}],
  ['booleano invalido',f=>{f.data.stk_item[1][5]='2';f.save();}],
  ['longitud invalida',f=>{f.data.stk_atributo[0][1]='x'.repeat(31);f.save();}],
  ['SKU extra',f=>{f.data.stk_item.push(['OTRO',null,null,null,null,null,null,null]);f.save();}],
  ['entero fuera de rango',f=>{f.data.stk_atributo[0][8]='9007199254740993';f.save();}],
  ['multihex mismo atributo y orden',f=>{f.data.stk_atributo_color_hex.push(['4','RED','#123456','0']);f.save();}],
  ['multihex orden con ceros iniciales',f=>{f.data.stk_atributo_color_hex.push(['4','RED','#123456','00']);f.save();}],
  ['multihex orden cero negativo',f=>{f.data.stk_atributo_color_hex.push(['4','RED','#123456','-0']);f.save();}],
  ['multihex mismo atributo y hex',f=>{f.data.stk_atributo_color_hex.push(['4','RED','#FF0000','1']);f.save();}],
  ['multihex hex con case distinto',f=>{f.data.stk_atributo_color_hex.push(['4','BLUE','#ffffff','2']);f.save();}],
  ['multihex hex con espacio final',f=>{f.data.stk_atributo_color_hex.push(['4','RED','#FF0000 ','1']);f.save();}],
]) test(`bloquea ${name}`,()=>{const f=fixture();change(f);f.approve();blocked(f);});
for(const table of ['clientes','pedido','pago','usuario','sesiones','erp_outbox'])
  test(`rechaza carga no permitida: ${table}`,()=>{const f=fixture();
    fs.writeFileSync(f.erp,fs.readFileSync(f.erp,'utf8').replace('__end__',`${table}\t31\n__end__`));f.approve();blocked(f);});
for(const [name,change] of [
  ['HEX corrupto',s=>s.replace('46494c','GG')],
  ['UTF8 invalido',s=>s.replace('46494c','ff')],
  ['truncado sin footer',s=>s.slice(0,s.lastIndexOf('__end__'))],
  ['truncado de tabla entera',s=>s.split('\n').filter(l=>!l.startsWith('stk_atributo_nodo\t')).join('\n')],
  ['conteo incorrecto',s=>s.replace('__count__\tstk_item\t3','__count__\tstk_item\t4')],
  ['warnings conversion',s=>s.replace('__end__','Warning\t1300\tConversion fallida\n__end__')],
  ['datos despues del footer',s=>s+'stk_item\t31\n'],
  ['identidad equivocada',s=>s.replace(Buffer.from('fictional').toString('hex'),Buffer.from('otro').toString('hex'))],
]) test(`bloquea archivo ${name}`,()=>{const f=fixture();fs.writeFileSync(f.erp,change(fs.readFileSync(f.erp,'utf8')));f.approve();blocked(f);});
test('rechaza hashes incorrectos y contenido modificado tras aprobacion',()=>{
  const f=fixture();fs.appendFileSync(f.erp,'\n');blocked(f);
  const g=fixture(),approval=JSON.parse(fs.readFileSync(g.approval));approval.policySha256='0'.repeat(64);
  fs.writeFileSync(g.approval,JSON.stringify(approval));blocked(g);
});
test('JSON roto y aprobacion ausente fallan sin exponer contenido',()=>{
  const f=fixture();fs.writeFileSync(f.policy,'{');blocked(f);
  const g=fixture();fs.unlinkSync(g.approval);blocked(g);
});
test('archivo mayor a 32 MiB se bloquea antes de decodificar',()=>{
  const f=fixture();fs.writeFileSync(f.erp,Buffer.alloc(32*1024*1024+1));f.approve();blocked(f);
});
test('columnas extra y claves de politica no permitidas se bloquean',()=>{
  const f=fixture();fs.writeFileSync(f.erp,fs.readFileSync(f.erp,'utf8').replace('stk_item\t','stk_item\t31\t'));f.approve();blocked(f);
  const g=fixture();g.p.clientes=true;g.save();g.approve();blocked(g);
});
test('perfil sin extras back ni imagen permite tablas opcionales vacias',()=>{
  const f=fixture();f.p.colorAttributeIds=[];f.p.includeColorExtras=false;f.p.images={};
  f.data.colors=[];f.data.color_groups=[];f.data.stk_atributo_color_hex=[];f.save();f.approve();
  const approval=JSON.parse(fs.readFileSync(f.approval));approval.backSha256=null;
  fs.writeFileSync(f.approval,JSON.stringify(approval));assert.equal(f.run('compile','-').status,0);
});
test('no sobrescribe salida existente',()=>{const f=fixture();assert.equal(f.run().status,0);assert.notEqual(f.run().status,0);});
test('multihex permite mismo orden y hex bajo otro atributo',()=>{
  const f=fixture();f.data.stk_atributo_color_hex.push(['4','RED','#FFFFFF','1']);f.save();f.approve();
  const result=f.run();assert.equal(result.status,0,result.stderr);
});
