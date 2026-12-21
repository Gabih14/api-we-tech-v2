'use strict';
// Herramienta de ensayo. No importa AppModule/main, dotenv, WG ni Nave.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const ROOT = path.resolve(__dirname, '../..');
const DB = 'we_tech_checkout_test';
const HOST = 'mysql_wg_v5_descartable';
const HOSTNAME = 'wg-v5-fin-test';
const sha = (value) => createHash('sha256').update(value).digest('hex');
const flags = {
  APP_ENV: 'test',
  ERP_SOLO_LECTURA: 'true',
  TIENDA_MANTENIMIENTO: 'true',
  WG_API_ACTIVA: 'false',
  WG_DESPACHO_ACTIVO: 'false',
  WG_LECTURAS_ACTIVAS: 'false',
};
function validarMigracion(sql) {
  const statements = sql
    .replace(/--[^\n]*/g, '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  assert.equal(statements.length, 6, 'Cantidad de sentencias V5 inesperada');
  const reglas = [
    /^SET @v5_destino_ok=/,
    /^SET @v5_guard_sql=/,
    /^PREPARE v5_guard /,
    /^EXECUTE v5_guard$/,
    /^DEALLOCATE PREPARE v5_guard$/,
    /^CREATE TABLE checkout_wg_pago \(/,
  ];
  statements.forEach((s, i) =>
    assert.match(s, reglas[i], 'Sentencia V5 no aprobada'),
  );
  const sinClausulasFK = statements
    .join('\n')
    .replace(/\bON DELETE RESTRICT\b/gi, '');
  assert(
    !/\b(?:ALTER|INSERT|UPDATE|DELETE|DROP|TRUNCATE|TRIGGER)\b/i.test(
      sinClausulasFK,
    ),
    'V5 excede CREATE TABLE',
  );
  return statements;
}
function archivoPrivado(file) {
  const stat = fs.statSync(file);
  assert(
    stat.isFile() && (stat.mode & 0o077) === 0,
    'Perfil debe ser privado 0600',
  );
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function configuracion(admin = false) {
  for (const [key, value] of Object.entries(flags))
    assert.equal(process.env[key], value, 'Flag requerido');
  const c = archivoPrivado(`/run/private/${admin ? 'root' : 'app'}.json`);
  assert.deepEqual(Object.keys(c).sort(), [
    'hostname',
    'manifestSha256',
    'password',
    'user',
    'uuid',
  ]);
  assert.equal(c.user, admin ? 'root' : 'v5_test');
  assert.equal(c.hostname, HOSTNAME);
  assert.match(c.uuid, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
  assert.match(c.manifestSha256, /^[a-f0-9]{64}$/);
  assert(
    typeof c.password === 'string' && c.password.length >= 24,
    'Secreto exclusivo de ensayo requerido',
  );
  const manifest = fs.readFileSync(path.join(ROOT, 'INPUTS.sha256'));
  assert.equal(
    sha(manifest),
    c.manifestSha256,
    'Manifest distinto al aprobado',
  );
  for (const line of manifest.toString().trim().split('\n')) {
    const match = /^([a-f0-9]{64})  ([A-Za-z0-9_./-]+)$/.exec(line);
    assert(
      match &&
        !match[2].split('/').includes('..') &&
        !path.isAbsolute(match[2]),
      'Ruta de manifest invalida',
    );
    const file = path.join(ROOT, match[2]);
    assert(
      fs.realpathSync(file).startsWith(ROOT + path.sep),
      'Archivo fuera del artefacto',
    );
    assert.equal(
      sha(fs.readFileSync(file)),
      match[1],
      'Archivo diferente al aprobado',
    );
  }
  validarMigracion(
    fs.readFileSync(
      path.join(ROOT, 'migrations/20261216_checkout_wg_pago.sql'),
      'utf8',
    ),
  );
  return c;
}
function autorizar(phase) {
  assert.equal(
    process.env.V5_AUTORIZACION,
    phase,
    'Falta autorizacion especifica de esta fase',
  );
  const stat = fs.statSync('/evidence');
  assert(
    stat.isDirectory() && (stat.mode & 0o077) === 0,
    'Directorio privado 0700 de evidencia requerido',
  );
}
function entidades() {
  require('reflect-metadata');
  const orm = require('typeorm');
  const {
    CheckoutWgIntento,
  } = require('../../dist/src/erp/checkout-wg/checkout-wg-intento.entity');
  const {
    CheckoutWgPagoRegistro,
  } = require('../../dist/src/erp/checkout-wg/checkout-wg-financiero.entity');
  const {
    CheckoutWgFinancieroService,
  } = require('../../dist/src/erp/checkout-wg/checkout-wg-financiero.service');
  const { ErpOutbox } = require('../../dist/src/erp/outbox/erp-outbox.entity');
  const { Pedido } = require('../../dist/src/pedido/entities/pedido.entity');
  // Columnas reales de Pedido; omite exclusivamente relaciones a entidades ajenas
  // al ensayo. No sincroniza ni altera una tabla existente.
  const columns = Object.fromEntries(
    orm
      .getMetadataArgsStorage()
      .columns.filter((c) => c.target === Pedido)
      .map((c) => {
        const generated = orm
          .getMetadataArgsStorage()
          .generations.find(
            (g) => g.target === Pedido && g.propertyName === c.propertyName,
          );
        return [
          c.propertyName,
          {
            ...c.options,
            type:
              c.options.type ||
              Reflect.getMetadata(
                'design:type',
                Pedido.prototype,
                c.propertyName,
              ),
            ...(generated ? { generated: generated.strategy } : {}),
          },
        ];
      }),
  );
  const pedidoSchema = new orm.EntitySchema({
    name: 'Pedido',
    target: Pedido,
    tableName: 'pedido',
    columns,
  });
  return {
    orm,
    CheckoutWgIntento,
    CheckoutWgPagoRegistro,
    CheckoutWgFinancieroService,
    ErpOutbox,
    Pedido,
    lista: [CheckoutWgIntento, CheckoutWgPagoRegistro, ErpOutbox, pedidoSchema],
  };
}
function opciones(c, withDb = true) {
  return {
    host: HOST,
    port: 3306,
    user: c.user,
    password: c.password,
    ...(withDb ? { database: DB } : {}),
    connectTimeout: 5000,
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
    timezone: 'Z',
  };
}
async function identidad(query, c) {
  const rows = await query(
    'SELECT DATABASE() db, @@server_uuid uuid, @@hostname hostname, VERSION() version, @@innodb_flush_log_at_trx_commit flush_log',
  );
  const row = rows[0];
  assert.equal(row.uuid.toLowerCase(), c.uuid.toLowerCase());
  assert.equal(row.hostname, c.hostname);
  assert.equal(row.version.split('-')[0], '8.0.46');
  assert.equal(Number(row.flush_log), 1, 'Durabilidad InnoDB requerida');
  assert(row.db === DB || row.db === null, 'Esquema no permitido');
  return {
    uuid: row.uuid,
    hostname: row.hostname,
    version: row.version,
    flushLog: Number(row.flush_log),
  };
}
async function conectar(c) {
  const e = entidades();
  const o = opciones(c);
  const ds = new e.orm.DataSource({
    ...o,
    type: 'mysql',
    username: c.user,
    entities: e.lista,
    synchronize: false,
    migrationsRun: false,
    logging: false,
    extra: { connectionLimit: 8, decimalNumbers: false },
  });
  await ds.initialize();
  try {
    await identidad((sql, args) => ds.query(sql, args), c);
    const grants = (await ds.query('SHOW GRANTS')).map((row) =>
      String(Object.values(row)[0]),
    );
    const allowed =
      /^GRANT (SELECT, INSERT, UPDATE|SELECT) ON `we_tech_checkout_test`\.`(checkout_wg_pago|checkout_wg_intento|erp_outbox|pedido)` TO /;
    assert(
      grants.every(
        (g) =>
          (allowed.test(g) || /^GRANT USAGE ON \*\.\* TO /.test(g)) &&
          !/WITH GRANT OPTION/.test(g),
      ),
      'Permisos excesivos',
    );
    for (const table of [
      'checkout_wg_pago',
      'checkout_wg_intento',
      'erp_outbox',
    ]) {
      assert(
        grants.some((g) =>
          g.startsWith(
            'GRANT SELECT, INSERT, UPDATE ON `we_tech_checkout_test`.`' +
              table +
              '` TO ',
          ),
        ),
        'Permiso de tabla insuficiente',
      );
    }
    assert(
      grants.some((g) =>
        g.startsWith('GRANT SELECT ON `we_tech_checkout_test`.`pedido` TO '),
      ),
      'Pedido debe ser solo lectura',
    );
    const tables = await ds.query('SHOW FULL TABLES');
    assert.deepEqual(tables.map((t) => Object.values(t)[0]).sort(), [
      'checkout_wg_intento',
      'checkout_wg_pago',
      'erp_outbox',
      'pedido',
    ]);
    return { ds, ...e };
  } catch (error) {
    await ds.destroy();
    throw error;
  }
}
function evidencia(nombre, data) {
  assert.match(nombre, /^[a-z0-9-]+$/);
  nombre += '.json';
  assert.equal(
    fs.statSync('/evidence').mode & 0o077,
    0,
    'Evidencia debe ser privada',
  );
  const text = JSON.stringify(data, null, 2) + '\n';
  const file = '/evidence/' + nombre;
  fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(file + '.sha256', `${sha(text)}  ${nombre}\n`, {
    flag: 'wx',
    mode: 0o600,
  });
}
module.exports = {
  ROOT,
  DB,
  HOST,
  HOSTNAME,
  sha,
  flags,
  validarMigracion,
  configuracion,
  autorizar,
  entidades,
  opciones,
  identidad,
  conectar,
  evidencia,
};
