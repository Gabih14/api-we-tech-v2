import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

describe('Arranque real con WG habilitado', () => {
  it('rechaza AppModule antes de abrir conexiones o iniciar cron', () => {
    const script = [
      "const { DataSource } = require('typeorm');",
      'let connections = 0;',
      "DataSource.prototype.initialize = function () { connections++; throw new Error('DB no permitida'); };",
      "global.setInterval = () => { throw new Error('Cron no permitido'); };",
      'function report(error) {',
      '  process.stdout.write(JSON.stringify({ connections, error: error.message }));',
      '  process.exit(0);',
      '}',
      "process.once('unhandledRejection', report);",
      "const { AppModule } = require('./src/app.module');",
      "const { NestFactory } = require('@nestjs/core');",
      'NestFactory.create(AppModule, { logger: false, abortOnError: false })',
      '  .then(() => process.exit(2)).catch(report);',
    ].join('\n');
    const child = spawnSync(
      process.execPath,
      [
        '-r',
        'ts-node/register/transpile-only',
        '-r',
        'tsconfig-paths/register',
        '-e',
        script,
      ],
      {
        cwd: resolve(__dirname, '../..'),
        env: { ...process.env, WG_API_ACTIVA: 'true' },
        encoding: 'utf8',
        timeout: 20000,
      },
    );
    expect(child.error).toBeUndefined();
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({
      connections: 0,
      error: 'WG_API_ACTIVA=true: no esta implementado el despacho WG desde checkout (E1-2C/D)',
    });
  }, 25000);
});
