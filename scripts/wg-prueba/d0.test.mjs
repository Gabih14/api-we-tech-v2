import { test, mock as nodeMock } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { evidence, getJson, run } from './d0.mjs';

const env = { D0_WG_URL: 'https://wg.invalid:8443/', D0_WG_TOKEN: 'secreto-local', D0_WG_CA_CERT: 'ca-falsa' };
const read = () => Buffer.from('CA simulada');
function mock(responses) {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, options });
    assert.ok(responses.length, 'Llamada inesperada');
    return responses.shift();
  };
  return { calls, request };
}
test('consulta estado sin token, identidad y sólo el histórico pedido', async () => {
  const m = mock([{ status: 200, body: { modo: 'PRUEBA' } },
    { status: 200, body: { origen: 'tienda', permisos: ['catalogo', 'pedidos'], token: 'secreto-local' } },
    { status: 200, body: { caminoViejo: true, factura: { comprobante: 'privado', total: '12.34' }, saldo: '0.00', reemplazaA: {} } }]);
  const result = await run(['historico', '--wg-prueba', 'test-historico'], env, m.request, read);
  assert.deepEqual(m.calls.map((c) => c.url.pathname), ['/api/estado', '/api/servicio/yo', '/api/servicio/pedidos/tienda/test-historico']);
  assert.equal(m.calls[0].options.token, undefined);
  assert.equal(m.calls[1].options.token, env.D0_WG_TOKEN);
  assert.equal(result.informes[1].historico, true);
  assert.equal(result.informes[0].permisosCatalogoYPedidos, true);
  assert.equal(result.informes[1].saldoPresente, true);
  for (const privateValue of ['secreto-local', 'privado', '12.34', 'test-historico']) assert.ok(!JSON.stringify(result).includes(privateValue));
});
for (const body of [{ modo: 'REAL' }, {}, { modo: 'prueba' }]) {
  test(`bloquea ambiente no acreditado ${JSON.stringify(body)}`, async () => {
    const m = mock([{ status: 200, body }]);
    await assert.rejects(run(['yo', '--wg-prueba'], env, m.request, read));
    assert.equal(m.calls.length, 1);
    assert.equal(m.calls[0].options.token, undefined);
  });
}
test('no consulta históricos si /yo falla', async () => {
  const m = mock([{ status: 200, body: { modo: 'PRUEBA' } }, { status: 403, body: {} }]);
  await assert.rejects(run(['historico', '--wg-prueba', 'test-1'], env, m.request, read));
  assert.equal(m.calls.length, 2);
});
test('un 404 histórico queda como evidencia; no recrea ni reintenta', async () => {
  const m = mock([{ status: 200, body: { modo: 'PRUEBA' } }, { status: 200, body: {} }, { status: 404, body: {} }]);
  const result = await run(['historico', '--wg-prueba', 'test-ausente'], env, m.request, read);
  assert.equal(result.informes[1].http, 404);
  assert.equal(m.calls.length, 3);
});
test('cancelación histórica sólo genera plan sin red ni configuración', async () => {
  const result = await run(['cancelacion-historica-plan'], {}, () => assert.fail('Red prohibida'));
  assert.equal(result.escrituraImplementada, false);
});
test('rechazo histórico requiere 404 y bandera exacta; no prueba ausencia de mutaciones', () => {
  assert.equal(evidence(404, { detalle: { caminoViejo: true } }).rechazoHistorico, true);
  assert.equal(evidence(200, { detalle: { caminoViejo: true } }).rechazoHistorico, false);
  assert.equal(evidence(404, {}).rechazoHistorico, false);
});
test('descarta PII, mensajes, campos dinámicos y secretos de la evidencia', () => {
  const result = JSON.stringify(evidence(422, { email: 'persona@privado.invalid', error: 'secreto-local',
    token: { valor: 'secreto-local' }, factura: { cliente: 'Nombre privado' },
    detalle: { caminoViejo: true, mensaje: 'Nombre privado' } }));
  for (const value of ['persona@', 'secreto-local', 'Nombre privado']) assert.ok(!result.includes(value));
});
for (const [args, config] of [
  [['yo'], env], [['cancelar', '--wg-prueba'], env], [['yo', '--wg-prueba', 'extra'], env],
  [['historico', '--wg-prueba', '../otro'], env],
  [['yo', '--wg-prueba'], { ...env, D0_WG_URL: 'http://wg.invalid' }],
  [['yo', '--wg-prueba'], { ...env, D0_WG_URL: 'https://user:pass@wg.invalid' }],
  [['yo', '--wg-prueba'], { ...env, D0_WG_URL: 'https://wg.invalid/?secreto=1' }],
  [['yo', '--wg-prueba'], { ...env, D0_WG_TOKEN: '' }],
  [['yo', '--wg-prueba'], { ...env, D0_WG_CA_CERT: '' }],
]) test(`rechaza configuración o acción no permitida ${args[0]} ${config.D0_WG_URL}`, async () => {
  await assert.rejects(run(args, config, () => assert.fail('Red prohibida'), read));
});

// Intercepta https.request antes del socket: cubre el transporte sin red real.
for (const [label, status, contentType, data, succeeds] of [
  ['JSON', 200, 'application/json', '{"modo":"PRUEBA"}', true],
  ['redirección', 302, 'application/json', '{}', false],
  ['HTML', 200, 'text/html', '<html>privado</html>', false],
  ['JSON roto', 200, 'application/json', '{privado', false],
  ['JSON array', 200, 'application/json', '[]', false],
  ['respuesta excesiva', 200, 'application/json', 'x'.repeat(1024 * 1024 + 1), false],
]) test(`transporte GET seguro: ${label}`, async () => {
  let calls = 0;
  const intercept = nodeMock.method(https, 'request', (_url, options, callback) => {
    calls++;
    assert.equal(options.method, 'GET');
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.headers['X-Wetech-Service-Token'], 'falso-local');
    assert.equal(options.ca, 'CA local falsa');
    assert.ok(options.signal instanceof AbortSignal);
    const req = new EventEmitter();
    req.end = () => queueMicrotask(() => {
      const res = new EventEmitter();
      res.statusCode = status;
      res.headers = { 'content-type': contentType, location: 'https://otro.invalid' };
      res.resume = () => {};
      res.destroy = () => {};
      callback(res);
      res.emit('data', Buffer.from(data));
      res.emit('end');
    });
    return req;
  });
  try {
    const pending = getJson(new URL('https://wg.invalid/api/estado'), { ca: 'CA local falsa', token: 'falso-local' });
    if (succeeds) assert.deepEqual(await pending, { status: 200, body: { modo: 'PRUEBA' } });
    else await assert.rejects(pending);
    assert.equal(calls, 1);
  } finally { intercept.mock.restore(); }
});
