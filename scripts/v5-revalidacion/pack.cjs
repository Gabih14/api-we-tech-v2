'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),base=path.join(root,'.tmp/v5-financiero-d93bffeb-a3d4-4f74-acec-df79dfd767eb');
const H=require('../v5-grupo1/common.cjs'),sha=x=>createHash('sha256').update(x).digest('hex');
const out=path.join(root,'.tmp/v5-revalidacion-'+randomUUID());
assert.equal(sha(fs.readFileSync(base+'.tgz')),H.PIN.baseSha);
assert.equal(sha(fs.readFileSync(path.join(base,'INPUTS.sha256'))),H.PIN.baseManifest);
const source=JSON.parse(fs.readFileSync(path.join(base,'SOURCE.json'),'utf8'));
const financial='src/erp/checkout-wg/checkout-wg-financiero.service.ts';
assert.equal(sha(fs.readFileSync(path.join(root,financial))),source.sourceSha256[financial],'Financial service changed: separate review required');
fs.mkdirSync(path.join(out,'scripts/v5-revalidacion'),{recursive:true});
fs.mkdirSync(path.join(out,'scripts/v5-grupo1'),{recursive:true});
for(const name of ['common.cjs','pack.cjs','policy.cjs','offline.test.cjs'])fs.copyFileSync(path.join(__dirname,name),path.join(out,'scripts/v5-revalidacion',name));
fs.copyFileSync(path.join(root,'scripts/v5-grupo1/common.cjs'),path.join(out,'scripts/v5-grupo1/common.cjs'));
let exercise=fs.readFileSync(path.join(base,'scripts/v5-financiero-mysql/exercise.cjs'),'utf8');
function replace(from,to){assert.equal(exercise.split(from).length,2,'Unexpected baseline: '+from.slice(0,50));exercise=exercise.replace(from,to);}
replace("assert(['exercise', 'restart', 'crash-child'].includes(phase));","assert(['exercise', 'crash-child'].includes(phase)); // No container restart authorized.");
replace("    const [{ n }] = await ds.query('SELECT COUNT(*) n FROM checkout_wg_pago');\n    assert.equal(Number(n), 0, 'Ledger debe estar vacio');\n    let sequence = 0;","    const protectedBaseline = await C.iniciarEjercicio(ds);\n    let sequence = 1; // Preserve residual test-fin-v5-1 and group1 test-fin-v5-63.");
replace('assert(index <= 64);','assert(index <= 60);');
replace('      const r = await Promise.all(\n','      const settled = await Promise.allSettled(\n');
replace('      assert.equal(new Set(r.map((x) => x.id)).size, 1);',"      C.evidencia('concurrencia-completo',{todosTerminados:true,resultados:settled.map(x=>x.status==='fulfilled'?{ok:true,...x.value}:{ok:false,codigo:x.reason?.getResponse?.()?.code??'NO_CONFIRMADO'})});\n      assert(settled.every(x=>x.status==='fulfilled'),'Concurrent notifications failed; preserve all evidence');\n      const r=settled.map(x=>x.value);\n      assert.equal(new Set(r.map((x) => x.id)).size, 1);");
replace("    C.evidencia('ejercicio', {","    await C.finalizarEjercicio(ds,protectedBaseline);\n    C.evidencia('ejercicio', {");
replace('      reinicioMysqlPendiente: true,','      reinicioMysqlPendiente: true, // Explicitly NOT executed under this authorization.');
fs.writeFileSync(path.join(out,'scripts/v5-revalidacion/exercise.cjs'),exercise);
fs.writeFileSync(path.join(out,'OVERLAY.json'),JSON.stringify({baseArchiveSha256:H.PIN.baseSha,baseManifestSha256:H.PIN.baseManifest,
 financieroFuenteSha256:source.sourceSha256[financial],financieroCompiladoSha256:sha(fs.readFileSync(path.join(base,'dist/src/erp/checkout-wg/checkout-wg-financiero.service.js'))),
 servicioModificado:false,usaMetadataV4Original:true,namespace:'test-fin-v5-2..60',reinicioContenedorProhibido:true},null,2)+'\n');
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)]);
const manifest=walk(out).sort().map(f=>sha(fs.readFileSync(f))+'  '+path.relative(out,f).replaceAll('\\','/')).join('\n')+'\n';
fs.writeFileSync(path.join(out,'INPUTS.sha256'),manifest);
execFileSync('tar',['-czf',out+'.tgz','-C',out,'.']);
console.log(JSON.stringify({output:out,archive:out+'.tgz',sha256:sha(fs.readFileSync(out+'.tgz')),manifestSha256:sha(manifest),servicioModificado:false}));
