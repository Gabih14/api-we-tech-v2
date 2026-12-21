'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { validarMigracion, ROOT } = require('./common.cjs');
const sql = fs.readFileSync(
  path.join(ROOT, 'migrations/20261216_checkout_wg_pago.sql'),
  'utf8',
);
test('revision estatica: V5 solo contiene guard y CREATE checkout_wg_pago', () =>
  assert.equal(validarMigracion(sql).length, 6));
test('revision estatica: rechaza alteracion adicional de pedido NG', () =>
  assert.throws(() =>
    validarMigracion(sql + '\nALTER TABLE pedido ADD COLUMN intruso INT;'),
  ));
test('revision estatica: rechaza INSERT adicional en outbox', () =>
  assert.throws(() =>
    validarMigracion(sql + '\nINSERT INTO erp_outbox (id) VALUES (1);'),
  ));
test('revision estatica: rechaza DELETE adicional', () =>
  assert.throws(() => validarMigracion(sql + '\nDELETE FROM pedido;')));
test('revision estatica: rechaza cambio de tabla creada', () =>
  assert.throws(() =>
    validarMigracion(
      sql.replace('CREATE TABLE checkout_wg_pago (', 'CREATE TABLE pedido ('),
    ),
  ));
