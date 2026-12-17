// Datos EXCLUSIVAMENTE FICTICIOS para tests. Ninguna conexion ni credencial.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const MODEL = {
  stk_familia:['id','descripcion'],
  stk_item:['id','descripcion','grupo','subgrupo','familia','visible','is_padre','id_padre'],
  stk_atributo:['id','nombre','clase','grupo_atributo','subgrupo_atributo','grupo','subgrupo','color','orden'],
  stk_atributo_nodo:['arbol','camino','atributo','atributo_padre'],
  stk_atributo_color_hex:['id','atributo_id','hex','orden'],
  color_groups:['id','name','hex','sort_order'],
  colors:['id','stk_atributo_id','color_group_id','active','franja_horizontal'],
};
const BACK = new Set(['color_groups','colors']);
const fixturePolicy = () => ({exportApproved:true, commercialTextReviewedNoPersonalData:true,
  skus:['TEST-RED','TEST-BLUE'],attributeClasses:['Marca','Material','Peso Neto','Colores'],
  includeColorExtras:true,colorAttributeIds:['RED','BLUE'],imageHosts:['images.example.invalid'],
  images:{'TEST-RED':'https://images.example.invalid/test-red.png'},
  sourceIdentities:{erp:{hostname:'fictional',serverId:846062,versionPrefix:'8.0.46'},
    back:{hostname:'fictional',serverId:846062,versionPrefix:'8.0.46'}}});
function rows() {
  return {
    stk_familia:[['FIL','Filamentos ficticios']],
    stk_item:[['PARENT','Genérico ficticio','FILAMENTO 3D',null,'FIL','0','1',null],
      ['TEST-RED','PLA rojo ficticio','FILAMENTO 3D',null,'FIL','1','0','PARENT'],
      ['TEST-BLUE','PLA azul ficticio','FILAMENTO 3D','','FIL','1','0','PARENT']],
    stk_atributo:[['BRAND','Marca sintética','Marca',null,null,null,null,null,'1'],
      ['MAT','PLA','Material',null,null,null,null,null,'2'],
      ['WEIGHT','1 kg','Peso Neto',null,null,null,null,null,'3'],
      ['RED','Rojo','Colores',null,null,null,null,'#FF0000','4'],
      ['BLUE','Azul','Colores',null,null,null,null,'#0000FF','5']],
    stk_atributo_nodo:[['PARENT','1','BRAND',null],['PARENT','2','MAT',null],
      ['PARENT','3','WEIGHT',null],['TEST-RED','1','RED',null],['TEST-BLUE','1','BLUE',null]],
    stk_atributo_color_hex:[['1','RED','#FF0000','0'],['2','BLUE','#0000FF','0'],['3','BLUE','#FFFFFF','1']],
    color_groups:[['1','Primarios ficticios','#FF0000','0']],
    colors:[['1','RED','1','1','0'],['2','BLUE','1','1','1']],
  };
}
const hex = value => value === null ? '~' : Buffer.from(String(value)).toString('hex');
function tsv(role,data,p) {
  const identity=p.sourceIdentities[role];
  const lines=['1',['__source__',role,role==='erp'?'mdz3dstore':'we_tech_back',identity.hostname,
    String(identity.serverId),identity.versionPrefix].map((v,i)=>i?hex(v):v).join('\t')];
  for(const [table,columns] of Object.entries(MODEL)) {
    if(BACK.has(table)!==(role==='back') || (table==='stk_atributo_color_hex'&&!p.includeColorExtras)) continue;
    for(const row of data[table]) lines.push([table,...row.map(hex)].join('\t'));
    lines.push(['__count__',table,data[table].length].join('\t'));
  }
  lines.push(`__end__\t${role}`); return lines.join('\n')+'\n';
}
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function fixture() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'wg-catalogo-fixture-'));
  const p=fixturePolicy(), data=rows();
  const paths={root,policy:path.join(root,'policy.json'),erp:path.join(root,'erp.tsv'),
    back:path.join(root,'back.tsv'),approval:path.join(root,'approval.json'),out:path.join(root,'out')};
  const save=()=>{
    fs.writeFileSync(paths.policy,JSON.stringify(p));
    fs.writeFileSync(paths.erp,tsv('erp',data,p));fs.writeFileSync(paths.back,tsv('back',data,p));
  };
  const approve=()=>fs.writeFileSync(paths.approval,JSON.stringify({importApproved:true,
    policySha256:hash(paths.policy),erpSha256:hash(paths.erp),backSha256:hash(paths.back)}));
  const run=(mode='compile',back=paths.back)=>spawnSync(process.execPath,[path.join(__dirname,'pack.cjs'),
    mode,paths.policy,...(mode==='prepare'?[paths.out]:[paths.erp,back,...(mode==='review'?[paths.out]:[paths.approval,paths.out])])],
    {encoding:'utf8',windowsHide:true});
  save();approve();return{...paths,p,data,save,approve,run};
}
function insertSql(data,schemaNames={erp:'mdz3dstore',back:'we_tech_back'}) {
  return Object.entries(MODEL).flatMap(([table,cols])=>data[table].map(row=>
    `INSERT INTO ${schemaNames[BACK.has(table)?'back':'erp']}.${table} (${cols.map(c=>'`'+c+'`').join(',')}) VALUES (`+
    row.map((v,i)=>v===null?'NULL':['visible','is_padre','orden','sort_order','active','franja_horizontal','color_group_id'].includes(cols[i]) ||
      (cols[i]==='id'&&['colors','color_groups','stk_atributo_color_hex'].includes(table))?v:
      `CONVERT(UNHEX('${hex(v)}') USING utf8mb4)`).join(',')+');')).join('\n');
}
module.exports={MODEL,rows,fixture,fixturePolicy,tsv,hash,insertSql};
