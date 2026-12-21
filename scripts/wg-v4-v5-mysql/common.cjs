'use strict';
// Solo ensayo local de persistencia. Sin AppModule, dotenv, HTTP, WG ni Nave.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const ROOT = path.resolve(__dirname, '../..');
const DB = 'we_tech_checkout_test';
const HOST = 'mysql_wg_v4_v5_descartable';
const HOSTNAME = 'wg-v4-v5-test';
const MIGRACION = '20261218_checkout_wg_pedido_local.sql';
const sha = value => createHash('sha256').update(value).digest('hex');
const flags = { APP_ENV: 'test', ERP_SOLO_LECTURA: 'true', TIENDA_MANTENIMIENTO: 'true',
  WG_API_ACTIVA: 'false', WG_DESPACHO_ACTIVO: 'false', WG_LECTURAS_ACTIVAS: 'false',
  CHECKOUT_WG_HTTP_ACTIVO: 'false', CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS: 'false' };
function sentencias(sql) {
  // Parser acotado a los SQL incluidos, sin procedures ni delimitadores alternos.
  return sql.replace(/--[^\n]*/g, '').split(';').map(s => s.trim()).filter(Boolean);
}
function validarMigracion(sql) {
  const ss = sentencias(sql);
  const reglas = [/^SET @wg_local_ok =/, /^SET @wg_local_guard =/,
    /^PREPARE wg_local_guard /, /^EXECUTE wg_local_guard$/, /^DEALLOCATE PREPARE wg_local_guard$/,
    /^ALTER TABLE pedido\s/, /^ALTER TABLE checkout_wg_intento\s/];
  assert.equal(ss.length, reglas.length);
  ss.forEach((s, i) => assert.match(s, reglas[i]));
  assert(!/\b(?:INSERT|DELETE|DROP|TRUNCATE|CREATE|GRANT)\b/i.test(
    ss.join('\n').replace(/ON DELETE RESTRICT/gi, '')));
  return ss;
}
function manifest() {
  const text = fs.readFileSync(path.join(ROOT, 'INPUTS.sha256'), 'utf8');
  for (const line of text.trim().split('\n')) {
    const m = /^([a-f0-9]{64})  ([A-Za-z0-9_./-]+)$/.exec(line);
    assert(m && !m[2].split('/').includes('..') && !path.isAbsolute(m[2]));
    const file = path.join(ROOT, m[2]);
    assert(fs.realpathSync(file).startsWith(ROOT + path.sep));
    assert.equal(sha(fs.readFileSync(file)), m[1], 'Artefacto modificado');
  }
  return sha(text);
}
function perfil(admin) {
  for (const [key, value] of Object.entries(flags)) assert.equal(process.env[key], value, 'Flag inseguro');
  const role = admin === 'assert' ? 'assert' : admin ? 'root' : 'app';
  const file = `/run/private/${role}.json`;
  assert.equal(fs.statSync(file).mode & 0o077, 0);
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(c.hostname, HOSTNAME);
  assert.equal(c.uuid,'698e8f0b-fc13-11f1-9959-fe0ff61815a8');
  assert.equal(c.user, role === 'root' ? 'root' : role === 'assert' ? 'joint_assert' : 'joint_test');
  assert.match(c.uuid, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
  assert(typeof c.password === 'string' && c.password.length >= 24);
  assert.equal(c.manifestSha256, manifest());
  return c;
}
function opciones(c, database = true) {
  return { host: HOST, port: 3306, user: c.user, password: c.password,
    ...(database ? { database: DB } : {}), supportBigNumbers: true, bigNumberStrings: true,
    decimalNumbers: false, timezone: 'Z', connectTimeout: 5000, multipleStatements: false };
}
async function identidad(q, c, database = true) {
  const [r] = await q('SELECT DATABASE() db, @@server_uuid uuid, @@hostname hostname, VERSION() version, @@innodb_flush_log_at_trx_commit flush_log, @@session.sql_mode modo, @@session.foreign_key_checks fk');
  assert.equal(r.uuid.toLowerCase(), c.uuid.toLowerCase());
  assert.equal(r.hostname, HOSTNAME);
  assert.equal(r.version.split('-')[0], '8.0.46');
  assert.equal(r.db, database ? DB : null);
  assert.equal(Number(r.flush_log), 1);
  assert.equal(Number(r.fk), 1);
  assert(/STRICT_(TRANS|ALL)_TABLES/.test(r.modo));
  return { uuid: r.uuid, hostname: r.hostname, version: r.version, db: r.db, flushLog: 1 };
}
function autorizar(value) {
  assert.equal(process.env.WG_JOINT_AUTORIZACION, value, 'Falta autorizacion de fase');
  assert.equal(fs.statSync('/evidence').mode & 0o077, 0);
}
function evidencia(nombre, data) {
  assert.match(nombre, /^[a-z0-9-]+$/);
  const file = nombre + '.json', text = JSON.stringify(data, null, 2) + '\n';
  fs.writeFileSync('/evidence/' + file, text, { mode: 0o600, flag: 'wx' });
  fs.writeFileSync('/evidence/' + file + '.sha256', `${sha(text)}  ${file}\n`, { mode: 0o600, flag: 'wx' });
}
module.exports = { ROOT, DB, HOST, HOSTNAME, MIGRACION, sha, flags, sentencias,
  validarMigracion, manifest, perfil, opciones, identidad, autorizar, evidencia };
