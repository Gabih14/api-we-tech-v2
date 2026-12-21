'use strict';
// Solo archivos/hashes locales: no compila V4 ni conecta a ningun motor/proveedor.
const fs=require('node:fs'),path=require('node:path'),a=require('node:assert/strict'),{execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const H=require('./common.cjs');
const ROOT=path.resolve(__dirname,'../..');
const files=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>{a(!e.isSymbolicLink());const f=path.join(d,e.name);return e.isDirectory()?files(f):[f];});
function main(){
 const base=path.join(ROOT,'.tmp/v5-financiero-d93bffeb-a3d4-4f74-acec-df79dfd767eb');
 a.equal(H.sha(fs.readFileSync(base+'.tgz')),H.PIN.baseSha);
 a.equal(H.sha(fs.readFileSync(path.join(base,'INPUTS.sha256'))),H.PIN.baseManifest);
 for(const line of fs.readFileSync(path.join(base,'INPUTS.sha256'),'utf8').trim().split('\n')){
  const m=/^([a-f0-9]{64})  ([A-Za-z0-9_./-]+)$/.exec(line);a(m&&!m[2].split('/').includes('..'));a.equal(H.sha(fs.readFileSync(path.join(base,m[2]))),m[1]);
 }
 const source=JSON.parse(fs.readFileSync(path.join(base,'SOURCE.json'),'utf8'));
 const financial='src/erp/checkout-wg/checkout-wg-financiero.service.ts';
 a.equal(H.sha(fs.readFileSync(path.join(ROOT,financial))),source.sourceSha256[financial],'Servicio financiero cambio: revisar antes de empaquetar');
 const out=path.join(ROOT,'.tmp/v5-grupo1-'+randomUUID());fs.mkdirSync(path.join(out,'scripts/v5-grupo1'),{recursive:true,mode:0o700});
 for(const name of ['common.cjs','run.cjs','pack.cjs','offline.test.cjs','grant-pedido.sql'])fs.copyFileSync(path.join(__dirname,name),path.join(out,'scripts/v5-grupo1',name));
 const compiled='dist/src/erp/checkout-wg/checkout-wg-financiero.service.js';
 fs.writeFileSync(path.join(out,'OVERLAY.json'),JSON.stringify({baseArchiveSha256:H.PIN.baseSha,baseManifestSha256:H.PIN.baseManifest,
  financieroFuenteSha256:source.sourceSha256[financial],financieroCompiladoSha256:H.sha(fs.readFileSync(path.join(base,compiled))),
  servicioModificado:false,usaMetadataV4Original:true,ejecucionMySQL:false,head:execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8',windowsHide:true}).trim()},null,2)+'\n');
 const manifest=files(out).sort().map(f=>H.sha(fs.readFileSync(f))+'  '+path.relative(out,f).replaceAll('\\','/')).join('\n')+'\n';
 fs.writeFileSync(path.join(out,'INPUTS.sha256'),manifest);
 H.validarOverlay(out,H.sha(manifest));
 execFileSync('tar',['-czf',out+'.tgz','-C',out,'.'],{windowsHide:true});const hash=H.sha(fs.readFileSync(out+'.tgz'));
 fs.writeFileSync(out+'.tgz.sha256',hash+'  '+path.basename(out)+'.tgz\n');
 console.log(JSON.stringify({output:out,archive:out+'.tgz',sha256:hash,manifestSha256:H.sha(manifest),baseArchiveSha256:H.PIN.baseSha,servicioFinancieroSinCambios:true,conexionesRealizadas:false}));
}
if(require.main===module){try{main();}catch{console.error('Preparacion detenida sin conexiones; revisar baseline/hash/servicio.');process.exitCode=1;}}
