import assert = require('node:assert/strict');
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { hostname, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createConnection, type Connection } from 'mysql2/promise';

/** Nunca carga .env ni utiliza puertos, esquemas o conexiones preexistentes. */
export async function disposableMysql(
  bin: string,
  engine: 'mysql8' | 'mariadb',
) {
  const directory = mkdtempSync(join(tmpdir(), 'wetech-d1-db-'));
  const checkDirectory = () => {
    assert.equal(
      dirname(resolve(directory)).toLowerCase(),
      resolve(tmpdir()).toLowerCase(),
    );
    assert.ok(basename(directory).startsWith('wetech-d1-db-'));
    assert.equal(
      realpathSync(directory).toLowerCase(),
      resolve(directory).toLowerCase(),
    );
  };
  checkDirectory();
  const socket = createServer();
  await new Promise<void>((r) => socket.listen(0, '127.0.0.1', r));
  const port = (socket.address() as AddressInfo).port;
  await new Promise<void>((r) => socket.close(() => r()));
  const database = 'wetech_d1_test_' + randomUUID().replaceAll('-', '');
  const password = randomUUID();
  const executable = join(bin, 'mysqld.exe');
  let child: ChildProcess | undefined;
  let currentPassword = engine === 'mysql8' ? '' : password;
  const options = () => ({
    host: '127.0.0.1',
    port,
    user: 'root',
    password: currentPassword,
    connectTimeout: 1000,
  });
  const verify = async (connection: Connection) => {
    const [rows] = await connection.query<any[]>(
      'SELECT @@hostname AS server, @@port AS port, @@datadir AS datadir, @@version AS version',
    );
    assert.equal(
      String(rows[0].server).toLowerCase(),
      hostname().toLowerCase(),
    );
    assert.equal(Number(rows[0].port), port);
    assert.equal(
      resolve(rows[0].datadir).toLowerCase(),
      resolve(directory).toLowerCase(),
    );
    assert.ok(child?.pid && child.exitCode === null);
    if (engine === 'mysql8') assert.match(rows[0].version, /^8\./);
    else assert.match(rows[0].version, /MariaDB/i);
    return rows[0].version as string;
  };
  const start = async () => {
    checkDirectory();
    child = spawn(
      executable,
      [
        '--no-defaults',
        `--datadir=${directory}`,
        '--bind-address=127.0.0.1',
        `--port=${port}`,
        '--console',
        '--innodb-buffer-pool-size=32M',
        ...(engine === 'mysql8' ? ['--mysqlx=OFF', '--skip-log-bin'] : []),
      ],
      { windowsHide: true, stdio: 'ignore', cwd: directory },
    );
    let spawnFailed = false;
    child.on('error', () => {
      spawnFailed = true;
    });
    for (let attempt = 0; attempt < 120; attempt++) {
      if (spawnFailed || child.exitCode !== null)
        throw new Error('No se inició el servidor descartable');
      let connection: Connection;
      try {
        connection = await createConnection(options());
      } catch {
        await delay(250);
        continue;
      }
      try {
        await verify(connection);
        return connection;
      } catch (error) {
        await connection.end();
        throw error;
      }
    }
    throw new Error('Timeout del servidor descartable');
  };
  const stop = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        const connection = await createConnection(options());
        try {
          await verify(connection);
          await connection.query('SHUTDOWN');
        } finally {
          await connection.end().catch(() => {});
        }
      } catch {
        /* Cerrar únicamente nuestro hijo si no aceptó SHUTDOWN. */
      }
      for (let i = 0; i < 40 && child.exitCode === null; i++) await delay(100);
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise<void>((r) => child!.once('exit', () => r()));
        child.kill();
        await exited;
      }
    }
  };
  const close = async () => {
    await stop();
    checkDirectory();
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  };
  try {
    // Inicialización exclusivamente sobre el directorio vacío recién creado.
    execFileSync(
      engine === 'mysql8' ? executable : join(bin, 'mysql_install_db.exe'),
      engine === 'mysql8'
        ? ['--no-defaults', '--initialize-insecure', `--datadir=${directory}`]
        : [
            `--datadir=${directory}`,
            `--port=${port}`,
            `--password=${password}`,
          ],
      { windowsHide: true, stdio: 'ignore', cwd: directory, timeout: 60000 },
    );
    const connection = await start();
    try {
      const version = await verify(connection);
      assert.match(database, /^wetech_d1_test_[a-f0-9]{32}$/);
      const [existing] = await connection.query<any[]>(
        'SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',
        [database],
      );
      assert.equal(existing.length, 0);
      console.info(
        JSON.stringify({
          destinoDescartableVerificado: true,
          engine,
          version,
          host: '127.0.0.1',
          port,
          server: hostname(),
          database,
          directorioPropioVerificado: true,
        }),
      );
      if (engine === 'mysql8') {
        await connection.query(
          "ALTER USER 'root'@'localhost' IDENTIFIED BY ?",
          [password],
        );
        currentPassword = password;
      }
      await connection.query('CREATE DATABASE `' + database + '`');
    } finally {
      await connection.end();
    }
    return {
      database,
      options: {
        ...options(),
        type: 'mysql' as const,
        username: 'root',
        database,
      },
      close,
      restart: async () => {
        await stop();
        const connection = await start();
        await connection.end();
      },
    };
  } catch {
    await close();
    throw new Error(
      'Preparación descartable fallida; no se utilizaron bases existentes',
    );
  }
}
