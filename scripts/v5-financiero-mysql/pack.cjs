'use strict';
// Compila y empaqueta localmente. No conecta a MySQL ni ejecuta el ensayo.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const C = require('./common.cjs');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    assert(!e.isSymbolicLink(), 'No incluir symlinks');
    const f = path.join(dir, e.name);
    return e.isDirectory() ? files(f) : [f];
  });
}
function main() {
  const root = C.ROOT;
  const output = path.join(root, '.tmp/v5-financiero-' + randomUUID());
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  const trackedInputs = ['src', 'migrations', 'scripts/v5-financiero-mysql']
    .flatMap((p) => files(path.join(root, p)))
    .filter((f) => /\.(ts|cjs|sql)$/.test(f));
  const before = Object.fromEntries(
    trackedInputs.map((f) => [
      path.relative(root, f).replaceAll('\\', '/'),
      C.sha(fs.readFileSync(f)),
    ]),
  );
  execFileSync(
    process.execPath,
    [
      path.join(root, 'node_modules/typescript/bin/tsc'),
      '--project',
      'tsconfig.build.json',
      '--outDir',
      path.join(output, 'dist'),
      '--incremental',
      'false',
      '--declaration',
      'false',
      '--sourceMap',
      'false',
    ],
    { cwd: root, stdio: 'pipe', windowsHide: true },
  );
  for (const [f, hash] of Object.entries(before))
    assert.equal(
      C.sha(fs.readFileSync(path.join(root, f))),
      hash,
      'Fuente cambio durante compilacion',
    );
  for (const p of [
    'package.json',
    'pnpm-lock.yaml',
    'migrations/20261212_create_checkout_wg_intento.sql',
    'migrations/20261207_create_erp_outbox.sql',
    'migrations/20261209_outbox_revision_pagos.sql',
    'migrations/20261216_checkout_wg_pago.sql',
  ]) {
    fs.mkdirSync(path.dirname(path.join(output, p)), { recursive: true });
    fs.copyFileSync(path.join(root, p), path.join(output, p));
  }
  const tools = 'scripts/v5-financiero-mysql';
  fs.mkdirSync(path.join(output, tools), { recursive: true });
  for (const f of ['common.cjs', 'prepare.cjs', 'exercise.cjs'])
    fs.copyFileSync(path.join(root, tools, f), path.join(output, tools, f));
  fs.copyFileSync(
    path.join(root, tools, 'Dockerfile'),
    path.join(output, 'Dockerfile'),
  );
  const source = {
    head: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
    }).trim(),
    sourceSha256: before,
    generatedAt: new Date().toISOString(),
    suiteMysqlEjecutada: false,
  };
  fs.writeFileSync(
    path.join(output, 'SOURCE.json'),
    JSON.stringify(source, null, 2) + '\n',
  );
  C.validarMigracion(
    fs.readFileSync(
      path.join(output, 'migrations/20261216_checkout_wg_pago.sql'),
      'utf8',
    ),
  );
  const list = files(output).sort();
  for (const f of list)
    assert(
      !/(?:\.env|\.git|\.pem|\.key|\.crt|private|node_modules)/i.test(
        path.relative(output, f),
      ),
      'Archivo no autorizado',
    );
  const manifest =
    list
      .map(
        (f) =>
          `${C.sha(fs.readFileSync(f))}  ${path.relative(output, f).replaceAll('\\', '/')}`,
      )
      .join('\n') + '\n';
  fs.writeFileSync(path.join(output, 'INPUTS.sha256'), manifest);
  console.log(
    JSON.stringify({
      output,
      files: list.length,
      manifestSha256: C.sha(manifest),
      conexionesRealizadas: false,
    }),
  );
}
if (require.main === module) {
  try {
    main();
  } catch {
    console.error(
      'No se preparo artefacto completo; conservar directorio parcial y revisar. Sin conexiones MySQL.',
    );
    process.exitCode = 1;
  }
}
