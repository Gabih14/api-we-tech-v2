'use strict';
// Compila y congela entradas locales. No ejecuta Docker, conexiones ni SQL.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const C = require('./common.cjs');
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  assert(!e.isSymbolicLink());
  const f = path.join(dir, e.name);
  return e.isDirectory() ? files(f) : [f];
});
async function main() {
  const output = path.join(C.ROOT, '.tmp/wg-pedido-' + randomUUID());
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  const inputs = ['src', 'scripts/wg-pedido-mysql'].flatMap(d => files(path.join(C.ROOT, d)))
    .filter(f => /\.(ts|cjs)$/.test(f));
  const extras = ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'tsconfig.build.json',
    'scripts/v5-financiero-mysql/common.cjs', 'migrations/20261212_create_checkout_wg_intento.sql',
    'migrations/20261207_create_erp_outbox.sql', 'migrations/20261209_outbox_revision_pagos.sql',
    'migrations/20261216_checkout_wg_pago.sql', 'migrations/' + C.MIGRACION];
  const hashes = Object.fromEntries([...inputs, ...extras.map(f => path.join(C.ROOT, f))]
    .map(f => [path.relative(C.ROOT, f).replaceAll('\\', '/'), C.sha(fs.readFileSync(f))]));
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--project', 'tsconfig.build.json',
    '--outDir', path.join(output, 'dist'), '--incremental', 'false', '--declaration', 'false', '--sourceMap', 'false'],
    { cwd: C.ROOT, stdio: 'pipe', windowsHide: true });
  for (const [f, hash] of Object.entries(hashes)) assert.equal(C.sha(fs.readFileSync(path.join(C.ROOT, f))), hash);
  for (const f of [...extras, ...files(path.join(C.ROOT, 'scripts/wg-pedido-mysql'))
    .map(f => path.relative(C.ROOT, f))]) {
    const target = path.join(output, f); fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(C.ROOT, f), target);
  }
  const e = require(path.join(output, 'scripts/v5-financiero-mysql/common.cjs')).entidades();
  const ds = new e.orm.DataSource({ type: 'mysql', host: 'metadata-only.invalid',
    database: C.DB, entities: e.lista, synchronize: false, migrationsRun: false });
  await ds.buildMetadatas(); // Solo memoria: nunca initialize/conexion.
  assert.equal(ds.driver.normalizeType(ds.getMetadata(e.Pedido).findColumnWithPropertyName('total')), 'int');
  fs.writeFileSync(path.join(output, 'METADATA.json'), JSON.stringify({
    conexionInicializada: ds.isInitialized,
    tablas: ds.entityMetadatas.map(m => ({ tabla: m.tableName, columnas: m.columns.map(col => ({
      columna: col.databaseName, tipo: ds.driver.normalizeType(col), nullable: col.isNullable,
      precision: col.precision, escala: col.scale })) })) }, null, 2));
  fs.writeFileSync(path.join(output, 'SOURCE.json'), JSON.stringify({
    head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: C.ROOT, encoding: 'utf8', windowsHide: true }).trim(),
    fuentes: hashes, compiladoLocal: true, mysqlEjecutado: false }, null, 2));
  C.validarMigracion(fs.readFileSync(path.join(output, 'migrations', C.MIGRACION), 'utf8'));
  const list = files(output).sort();
  for (const f of list) assert(!/(?:^|[/\\])(?:\.env|\.git|node_modules|private)(?:$|[/\\.])|\.(?:crt|pem|key)$/i.test(path.relative(output, f)));
  const manifest = list.map(f => `${C.sha(fs.readFileSync(f))}  ${path.relative(output, f).replaceAll('\\', '/')}`).join('\n') + '\n';
  fs.writeFileSync(path.join(output, 'INPUTS.sha256'), manifest);
  const archive = output + '.tgz';
  execFileSync('tar', ['-czf', archive, '-C', output, '.'], { windowsHide: true });
  const hash = C.sha(fs.readFileSync(archive));
  fs.writeFileSync(archive + '.sha256', `${hash}  ${path.basename(archive)}\n`);
  console.log(JSON.stringify({ output, archive, sha256: hash, manifestSha256: C.sha(manifest), archivos: list.length, mysqlEjecutado: false }));
}
if (require.main === module) main().catch(() => { console.error('Paquete incompleto; sin conexiones ni SQL ejecutado.'); process.exitCode = 1; });
