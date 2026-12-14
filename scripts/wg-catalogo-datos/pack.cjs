// Herramienta OFFLINE. No abre sockets, ejecuta SQL ni lee credenciales.
const fs = require('node:fs'), path = require('node:path');
const { createHash } = require('node:crypto');
const { TextDecoder } = require('node:util');
const utf8 = new TextDecoder('utf-8', { fatal: true });
const MODEL = {
  stk_familia: ['id','descripcion'],
  stk_item: ['id','descripcion','grupo','subgrupo','familia','visible','is_padre','id_padre'],
  stk_atributo: ['id','nombre','clase','grupo_atributo','subgrupo_atributo','grupo','subgrupo','color','orden'],
  stk_atributo_nodo: ['arbol','camino','atributo','atributo_padre'],
  stk_atributo_color_hex: ['id','atributo_id','hex','orden'],
  color_groups: ['id','name','hex','sort_order'],
  colors: ['id','stk_atributo_id','color_group_id','active','franja_horizontal'],
};
const BACK = new Set(['colors','color_groups']);
const integer = new Set(['visible','is_padre','orden','sort_order','color_group_id','active','franja_horizontal']);
const flags = new Set(['visible','is_padre','active','franja_horizontal']);
const idPattern = /^[A-Za-z0-9._:/-]{1,20}$/;
function fail() { throw new Error('Paquete no conforme: revisar politica, datos, claves y aprobacion'); }
function sha(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function json(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/,'')); }
function directory(dir) {
  if (fs.existsSync(dir)) fail();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}
function write(dir, file, text) { fs.writeFileSync(path.join(dir, file), text, { mode: 0o600, flag: 'wx' }); }
function sqlText(value) { return value == null ? 'NULL' : `CONVERT(UNHEX('${Buffer.from(value,'utf8').toString('hex')}') USING utf8mb4)`; }
function quoted(values) { return values.map(value => `'${value}'`).join(','); }

function policy(file) {
  const p = json(file);
  const keys = ['exportApproved','commercialTextReviewedNoPersonalData','skus','attributeClasses','includeColorExtras','colorAttributeIds','imageHosts','images','sourceIdentities'];
  if (Object.keys(p).some(key => !keys.includes(key)) || p.exportApproved !== true || p.commercialTextReviewedNoPersonalData !== true ||
      !Array.isArray(p.skus) || p.skus.length < 1 || p.skus.length > 50 || new Set(p.skus).size !== p.skus.length ||
      p.skus.some(id => typeof id !== 'string' || !idPattern.test(id)) || !Array.isArray(p.attributeClasses) || p.attributeClasses.length < 1 ||
      p.attributeClasses.length > 30 || p.attributeClasses.some(c => typeof c !== 'string' || !/^[\p{L}\p{N} ._/-]{1,20}$/u.test(c)) ||
      new Set(p.attributeClasses).size !== p.attributeClasses.length ||
      typeof p.includeColorExtras !== 'boolean' || !Array.isArray(p.colorAttributeIds) ||
      p.colorAttributeIds.length > 100 || p.colorAttributeIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9._:-]{1,10}$/.test(id)) ||
      new Set(p.colorAttributeIds).size !== p.colorAttributeIds.length ||
      !Array.isArray(p.imageHosts) || !p.images || typeof p.images !== 'object' || Array.isArray(p.images)) fail();
  for (const role of ['erp', ...(p.colorAttributeIds.length ? ['back'] : [])]) {
    const source = p.sourceIdentities?.[role];
    if (!source || !/^[A-Za-z0-9_.-]{1,128}$/.test(source.hostname) ||
        !Number.isSafeInteger(source.serverId) || source.serverId < 0 ||
        !/^\d+\.\d+\.(?:\d+)?$/.test(source.versionPrefix)) fail();
  }
  for (const [id, raw] of Object.entries(p.images)) {
    if (!p.skus.includes(id) || typeof raw !== 'string' || Buffer.byteLength(raw) > 65535) fail();
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        !p.imageHosts.includes(url.hostname)) fail();
  }
  return p;
}

function sourceGuard(role, schema, tables, identity) {
  const expressions = [`DATABASE()='${schema}'`, `@@hostname='${identity.hostname}'`,
    `@@server_id=${identity.serverId}`, `VERSION() LIKE '${identity.versionPrefix}%'`,
    `(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='${schema}' AND TABLE_TYPE='BASE TABLE' AND TABLE_NAME IN (${quoted(tables)}))=${tables.length}`];
  return `-- SOLO LECTURA DE DATOS: SET/PREPARE son aserciones de sesion, sin DDL/DML.\n` +
    `SET @wg_source_ok=COALESCE(${expressions.join(' AND ')},0);\n` +
    `SET @wg_source_sql=IF(@wg_source_ok,'SELECT 1','SELECT * FROM information_schema.WG_ABORT_ORIGEN_NO_CONFORME');\n` +
    `PREPARE wg_source_guard FROM @wg_source_sql;\nEXECUTE wg_source_guard;\nDEALLOCATE PREPARE wg_source_guard;\n` +
    // El SELECT 1 del guard se suprime con una marca conocida en el parser, no como dato.
    `SELECT '__source__',HEX('${role}'),HEX(DATABASE()),HEX(@@hostname),HEX(CAST(@@server_id AS CHAR)),HEX(VERSION());\n`;
}

function selection(table, alias, from, where) {
  const fields = MODEL[table].map(col => {
    const expression = flags.has(col) ? `CAST(CAST(${alias}.${col} AS UNSIGNED) AS CHAR)` :
      integer.has(col) || (col === 'id' && ['colors','color_groups','stk_atributo_color_hex'].includes(table))
      ? `CAST(${alias}.${col} AS CHAR)` : `${alias}.${col}`;
    return `IF(${alias}.${col} IS NULL,'~',HEX(CONVERT(${expression} USING utf8mb4)))`;
  });
  return `SELECT '${table}',${fields.join(',')} FROM ${from} WHERE ${where};\nSHOW WARNINGS;\n` +
    `SELECT '__count__','${table}',COUNT(*) FROM ${from} WHERE ${where};\nSHOW WARNINGS;\n`;
}

function prepare(p, out) {
  const selected = quoted(p.skus), classes = quoted(p.attributeClasses);
  const trees = `SELECT i.id FROM mdz3dstore.stk_item i WHERE i.id IN (${selected}) UNION SELECT i.id_padre FROM mdz3dstore.stk_item i WHERE i.id IN (${selected}) AND i.id_padre IS NOT NULL`;
  const nodes = `FROM mdz3dstore.stk_atributo_nodo n INNER JOIN mdz3dstore.stk_atributo child ON child.id=n.atributo WHERE n.arbol IN (${trees}) AND child.clase IN (${classes})`;
  const attributes = `SELECT n.atributo ${nodes} UNION SELECT n.atributo_padre ${nodes} AND n.atributo_padre IS NOT NULL`;
  const erpTables = ['stk_familia','stk_item','stk_atributo','stk_atributo_nodo', ...(p.includeColorExtras ? ['stk_atributo_color_hex'] : [])];
  let erp = sourceGuard('erp','mdz3dstore',erpTables,p.sourceIdentities.erp);
  erp += selection('stk_familia','f','mdz3dstore.stk_familia f',`f.id IN (SELECT i.familia FROM mdz3dstore.stk_item i WHERE i.id IN (${trees}) AND i.familia IS NOT NULL)`);
  erp += selection('stk_item','i','mdz3dstore.stk_item i',`i.id IN (${trees})`);
  erp += selection('stk_atributo','a','mdz3dstore.stk_atributo a',`a.id IN (${attributes}) AND a.clase IN (${classes})`);
  erp += selection('stk_atributo_nodo','n','mdz3dstore.stk_atributo_nodo n INNER JOIN mdz3dstore.stk_atributo child ON child.id=n.atributo',`n.arbol IN (${trees}) AND child.clase IN (${classes})`);
  if (p.includeColorExtras) erp += selection('stk_atributo_color_hex','h','mdz3dstore.stk_atributo_color_hex h',`h.atributo_id IN (SELECT a.id FROM mdz3dstore.stk_atributo a WHERE a.id IN (${attributes}) AND a.clase='Colores')`);
  erp += "SELECT '__end__','erp';\n";
  let back = '-- Perfil minorista: no consultar ni exportar filas del back productivo.\n';
  if (p.colorAttributeIds.length) {
    const colors = quoted(p.colorAttributeIds);
    back = sourceGuard('back','we_tech_back',['colors','color_groups'],p.sourceIdentities.back);
    back += selection('color_groups','g','we_tech_back.color_groups g',`g.id IN (SELECT c.color_group_id FROM we_tech_back.colors c WHERE c.stk_atributo_id IN (${colors}))`);
    back += selection('colors','c','we_tech_back.colors c',`c.stk_atributo_id IN (${colors})`);
    back += "SELECT '__end__','back';\n";
  }
  directory(out); write(out,'export-erp.sql',erp); write(out,'export-back.sql',back);
  for (const file of ['00_guard.sql','10_schema.sql','30_validate.sql','40_select_grants.sql']) {
    write(out,file,fs.readFileSync(path.join(__dirname,file),'utf8'));
  }
}

function decode(cell) {
  if (cell === '~') return null;
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(cell)) fail();
  return utf8.decode(Buffer.from(cell,'hex'));
}
function parse(file, role, p) {
  const result = Object.fromEntries(Object.keys(MODEL).map(table => [table,[]]));
  if (file === '-') { if (role === 'erp' || p.colorAttributeIds.length) fail(); return result; }
  if (fs.statSync(file).size > 32 * 1024 * 1024) fail();
  let source = 0, ended = false, guarded = false;
  const expectedTables = Object.keys(MODEL).filter(table => BACK.has(table) === (role === 'back') &&
    (table !== 'stk_atributo_color_hex' || p.includeColorExtras));
  const counts = new Set();
  for (const line of fs.readFileSync(file,'utf8').split(/\r?\n/)) {
    if (!line) continue;
    if (ended) fail();
    if (line === '1') { if (guarded || source) fail(); guarded = true; continue; }
    const [table, ...cells] = line.split('\t');
    if (table === '__source__') {
      const values = cells.map(decode), expected = p.sourceIdentities[role];
      if (++source !== 1 || values.length !== 5 || values[0] !== role ||
          values[1] !== (role === 'erp' ? 'mdz3dstore' : 'we_tech_back') ||
          values[2] !== expected.hostname || values[3] !== String(expected.serverId) ||
          !values[4].startsWith(expected.versionPrefix)) fail();
      continue;
    }
    if (source !== 1 || !guarded) fail();
    if (table === '__count__') {
      const [name,count] = cells;
      if (cells.length !== 2 || !expectedTables.includes(name) || counts.has(name) ||
          !/^(0|[1-9][0-9]{0,4})$/.test(count) || Number(count) !== result[name].length) fail();
      counts.add(name); continue;
    }
    if (table === '__end__') {
      if (cells.length !== 1 || cells[0] !== role || counts.size !== expectedTables.length) fail();
      ended = true; continue;
    }
    if (!MODEL[table] || BACK.has(table) !== (role === 'back') || cells.length !== MODEL[table].length ||
        (table === 'stk_atributo_color_hex' && !p.includeColorExtras) || counts.has(table)) fail();
    result[table].push(Object.fromEntries(MODEL[table].map((key,i) => [key,decode(cells[i])])));
    if (result[table].length > 10000) fail();
  }
  if (source !== 1 || !guarded || !ended) fail();
  return result;
}

function validate(data,p) {
  const limits = { id:20, descripcion:2048, grupo:50, subgrupo:50, familia:20, id_padre:20,
    nombre:30, clase:20, grupo_atributo:50, subgrupo_atributo:50, color:11, arbol:20,
    camino:64, atributo:10, atributo_padre:10, atributo_id:10, hex:11, name:100, stk_atributo_id:10 };
  for (const [table,rows] of Object.entries(data)) {
    const keys = new Set();
    for (const row of rows) {
      const pk = table === 'stk_atributo_nodo' ? [row.arbol,row.camino] : [row.id];
      if (pk.some(v => v == null || !v.trim() || v !== v.trim()) || keys.has(JSON.stringify(pk))) fail();
      keys.add(JSON.stringify(pk));
      for (const [col,value] of Object.entries(row)) {
        if (value === null) continue;
        if (integer.has(col) || (col === 'id' && BACK.has(table)) || (col === 'id' && table === 'stk_atributo_color_hex')) {
          if (!/^-?\d+$/.test(value) || BigInt(value) < -2147483648n || BigInt(value) > 2147483647n ||
              (flags.has(col) && value !== '0' && value !== '1')) fail();
        } else if (limits[col] && Array.from(value).length > limits[col]) fail();
      }
      if ((table === 'stk_atributo' && row.id.length > 10) ||
          (table === 'stk_familia' && (row.descripcion?.length ?? 0) > 50) ||
          (table === 'color_groups' && (row.hex?.length ?? 0) > 7) ||
          (['stk_atributo_color_hex','colors','color_groups'].includes(table) && BigInt(row.id) <= 0n)) fail();
      if ((table === 'stk_atributo_color_hex' && (row.hex === null || row.orden === null || row.atributo_id === null)) ||
          (table === 'color_groups' && (row.name === null || row.sort_order === null))) fail();
    }
  }
  const items = new Map(data.stk_item.map(row => [row.id,row]));
  const attributes = new Map(data.stk_atributo.map(row => [row.id,row]));
  const families = new Set(data.stk_familia.map(row => row.id));
  const allowedItems = new Set(p.skus);
  for (const id of p.skus) { const row = items.get(id); if (!row) fail(); if (row.id_padre) allowedItems.add(row.id_padre); }
  for (const row of items.values()) {
    if (!allowedItems.has(row.id) || (row.id_padre !== null && !items.has(row.id_padre)) ||
        row.id_padre === row.id || (row.familia !== null && !families.has(row.familia))) fail();
    if (!p.skus.includes(row.id) && row.id_padre !== null) fail(); // No inventar cierre recursivo de padres.
    if (row.id_padre !== null && items.get(row.id_padre).id_padre !== null) fail();
  }
  const usedAttributes = new Set();
  for (const node of data.stk_atributo_nodo) {
    if (!items.has(node.arbol) || !attributes.has(node.atributo) ||
        (node.atributo_padre !== null && !attributes.has(node.atributo_padre))) fail();
    usedAttributes.add(node.atributo); if (node.atributo_padre) usedAttributes.add(node.atributo_padre);
  }
  for (const row of attributes.values()) if (!usedAttributes.has(row.id) || !p.attributeClasses.includes(row.clase)) fail();
  // Rechazo temprano de equivalencias ASCII/PAD SPACE y orden numerico exacto.
  // No simula toda la collation Unicode: los UNIQUE reales siguen siendo autoridad.
  const textKey = value => value.replace(/[A-Z]/g, letter => letter.toLowerCase()).replace(/ +$/,'');
  const hexOrders = new Set(), hexValues = new Set();
  for (const row of data.stk_atributo_color_hex) {
    if (attributes.get(row.atributo_id)?.clase !== 'Colores') fail();
    const orderKey = JSON.stringify([textKey(row.atributo_id),BigInt(row.orden).toString()]);
    const valueKey = JSON.stringify([textKey(row.atributo_id),textKey(row.hex)]);
    if (hexOrders.has(orderKey) || hexValues.has(valueKey)) fail();
    hexOrders.add(orderKey);hexValues.add(valueKey);
  }
  const groups = new Set(data.color_groups.map(row => row.id));
  for (const row of data.colors) if (!p.colorAttributeIds.includes(row.stk_atributo_id) ||
    attributes.get(row.stk_atributo_id)?.clase !== 'Colores' ||
    (row.color_group_id !== null && !groups.has(row.color_group_id)) || row.active == null || row.franja_horizontal == null) fail();
  if (data.colors.some(row => row.stk_atributo_id == null)) fail();
  if (new Set(data.colors.map(row => row.stk_atributo_id)).size !== data.colors.length) fail();
  if (data.stk_familia.some(row => !data.stk_item.some(item => item.familia === row.id)) ||
      data.color_groups.some(row => !data.colors.some(color => color.color_group_id === row.id))) fail();
}

function main() {
  const [mode, policyFile, erpFile, backFile, approvalFile, out] = process.argv.slice(2);
  const p = policy(policyFile);
  if (mode === 'prepare' && process.argv.length === 5) return prepare(p,erpFile);
  if (!['review','compile'].includes(mode) || !erpFile || !backFile || !approvalFile) fail();
  const erp = parse(erpFile,'erp',p), back = parse(backFile,'back',p);
  const data = Object.fromEntries(Object.keys(MODEL).map(table => [table,[...erp[table],...back[table]]]));
  validate(data,p);
  const hashes = { policySha256:sha(policyFile), erpSha256:sha(erpFile), backSha256:backFile === '-' ? null : sha(backFile) };
  if (mode === 'review' && !out) {
    directory(approvalFile);
    return write(approvalFile,'review.json',JSON.stringify({ hashes, counts:Object.fromEntries(Object.entries(data).map(([k,v]) => [k,v.length])), commercialData:data },null,2));
  }
  if (mode !== 'compile' || !out) fail();
  const approval = json(approvalFile);
  if (approval.importApproved !== true || Object.entries(hashes).some(([key,value]) => approval[key] !== value)) fail();
  const guard = fs.readFileSync(path.join(__dirname,'00_guard.sql'),'utf8');
  let sql = guard + "\nSET SESSION sql_mode='STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';\nSTART TRANSACTION;\n";
  // Tablas de negocio deben estar vacias. Una division no garantiza error en SELECT: usar guard preparado.
  const empty = [...Object.keys(MODEL), 'bas_moneda','stk_deposito','stk_precio','stk_existencia','stk_atributo_arbol']
    .map(t => `(SELECT COUNT(*) FROM ${BACK.has(t) ? 'we_tech_back_test' : 'mdz3dstore_test'}.${t})=0`).join(' AND ');
  sql += `SET @wg_empty=(${empty});\nSET @wg_empty_sql=IF(@wg_empty,'SELECT 1','SELECT * FROM information_schema.WG_ABORT_TABLAS_NO_VACIAS');\nPREPARE wg_empty_guard FROM @wg_empty_sql;\nEXECUTE wg_empty_guard;\nDEALLOCATE PREPARE wg_empty_guard;\n`;
  for (const table of Object.keys(MODEL)) for (const row of data[table]) {
    const cols = [...MODEL[table]];
    if (table === 'stk_item' && p.images[row.id]) { cols.push('foto'); row.foto = p.images[row.id]; }
    const values = cols.map(col => {
      if (row[col] == null) return 'NULL';
      if (integer.has(col) || (col === 'id' && (BACK.has(table) || table === 'stk_atributo_color_hex'))) return row[col];
      return sqlText(row[col]);
    });
    sql += `INSERT INTO ${BACK.has(table) ? 'we_tech_back_test' : 'mdz3dstore_test'}.${table} (${cols.map(c => '`'+c+'`').join(',')}) VALUES (${values.join(',')});\n`;
  }
  sql += 'COMMIT;\n';
  directory(out); write(out,'20_data.approved.sql',sql);
  write(out,'manifest.json',JSON.stringify({ ...hashes, sqlSha256:createHash('sha256').update(sql).digest('hex'), counts:Object.fromEntries(Object.entries(data).map(([k,v]) => [k,v.length])) },null,2));
}
try { main(); } catch { console.error('Operacion offline bloqueada. Revisar argumentos, politica, exportacion y aprobacion; no se imprime el contenido.'); process.exitCode=1; }
