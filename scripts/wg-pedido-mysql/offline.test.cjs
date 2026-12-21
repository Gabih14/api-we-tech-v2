'use strict';
// Solo verificaciones nuevas de preparacion. No carga mysql2 ni ejecutores.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./common.cjs');
const migration = fs.readFileSync(path.join(C.ROOT,'migrations',C.MIGRACION),'utf8');
test('solo cinco sentencias de guard y dos ALTER aprobados', () => assert.equal(C.validarMigracion(migration).length,7));
for (const extra of ['DROP TABLE pedido;', 'DELETE FROM pedido;', 'ALTER TABLE erp_outbox ADD x INT;'])
  test('rechaza SQL adicional: ' + extra.split(' ')[0], () => assert.throws(() => C.validarMigracion(migration+'\n'+extra)));
test('un CHECK requiere importe WG no nulo y positivo y legado NG no nulo', () => {
  assert.match(migration, /erp_camino='NG' AND total IS NOT NULL AND total_wg_centavos IS NULL/);
  assert.match(migration, /erp_camino='WG' AND total IS NULL AND total_wg_centavos IS NOT NULL AND total_wg_centavos>0/);
});
test('guard rechaza datos WG previos y fija MySQL, esquema e identidad', () => {
  for (const text of ["NOT EXISTS(SELECT 1 FROM pedido WHERE erp_camino='WG')", "DATABASE()='we_tech_checkout_test'",
    "='8.0.46'", '@@server_uuid=@checkout_expected_uuid', '@@hostname=@checkout_expected_hostname']) assert(migration.includes(text));
});
test('host nuevo y flags nuevos apagados, no reusa el destino financiero', () => {
  assert.equal(C.HOST,'mysql_wg_pedido_descartable');
  assert.equal(C.flags.CHECKOUT_WG_HTTP_ACTIVO,'false');
  assert.equal(C.flags.CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS,'false');
});
test('motor DECIMAL usa cadenas en ambos drivers', () => {
  const o = C.opciones({ user:'ficticio', password:'ficticio' });
  assert.equal(o.decimalNumbers,false); assert.equal(o.bigNumberStrings,true);
});
test('ejecutor simula ACK despues de COMMIT real sin operaciones Docker ni proveedores', () => {
  const text = fs.readFileSync(path.join(__dirname,'exercise.cjs'),'utf8');
  assert.match(text,/await commit\(\); throw Error\('ACK_SIMULADO/);
  assert(!/fetch\(|\.initialize\(.*WG|docker (?:kill|restart)|CheckoutWgFinancieroService\(/.test(text));
});
