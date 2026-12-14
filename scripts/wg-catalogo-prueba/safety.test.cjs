const { test } = require('node:test');
const assert = require('node:assert/strict');
const safety = require('./safety.cjs');
const env = { ...safety.FLAGS, PORT: '3000', CATALOGO_AUTH_ME: 'false',
  WG_CATALOGO_MONEDA: 'PES', WG_CA_CERT: '/run/private/ca-local.crt',
  WG_API_URL: 'https://192.168.10.50:8443', FRONTEND_URL: 'http://localhost:5174', ALLOWED_ORIGINS: 'http://localhost:5174' };

test('acepta configuracion aislada y rechaza cada flag inseguro antes de conectar', () => {
  safety.assertEnvironment(env);
  for (const name of Object.keys(safety.FLAGS)) assert.throws(() => safety.assertEnvironment({ ...env, [name]: 'incorrecto' }));
  for (const patch of [{ WG_API_URL: 'https://otro.example.invalid' }, { WG_API_URL: 'http://192.168.10.50:8443' },
    { WG_API_URL: 'https://192.168.10.50:8443/?token=no' }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { PORT: '3001' }, { WG_CATALOGO_MONEDA: '' }, { FRONTEND_URL: 'https://shop.wetech.ar' }]) {
    assert.throws(() => safety.assertEnvironment({ ...env, ...patch }));
  }
});
test('la confirmacion caduca y no se reutiliza durante el corte a REAL', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  const record = { confirmedByWG: true, environment: 'PRUEBA', expiresAt: '2026-12-12T12:00:00Z', databases: { erp: {}, back: {} } };
  safety.assertAttestation(record, now);
  for (const patch of [{ environment: 'REAL' }, { confirmedByWG: false }, { expiresAt: '2026-12-10T00:00:00Z' },
    { expiresAt: '2027-01-01T12:00:00Z' }, { databases: {} }]) assert.throws(() => safety.assertAttestation({ ...record, ...patch }, now));
});
test('yo no permite aceptar un token REAL, otra empresa ni permisos insuficientes', () => {
  const who = { nombre: 'tienda-prueba', empresa: 'principal', origen: 'tienda', permisos: ['catalogo'] };
  safety.assertWho(who);
  for (const patch of [{ nombre: 'tienda-real' }, { empresa: 'otra' }, { permisos: ['pedidos'] }]) assert.throws(() => safety.assertWho({ ...who, ...patch }));
});
test('deny HTTP previo a controladores y auth/me solo con consentimiento explicito', () => {
  assert.equal(safety.allowedRequest('GET', '/stk-item/catalogo?material=PLA'), true);
  assert.equal(safety.allowedRequest('GET', '/stk-item/catalogo/mayorista'), true);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) assert.equal(safety.allowedRequest(method, '/stk-item/catalogo'), false);
  for (const route of ['/pedido', '/pedido/test/erp-historico', '/stk-item/test', '/nave-webhook']) assert.equal(safety.allowedRequest('GET', route), false);
  assert.equal(safety.allowedRequest('GET', '/auth/me'), false);
  assert.equal(safety.allowedRequest('GET', '/auth/me', true), true);
});
test('no envia POST WG aunque un consumidor intente saltar la ruta HTTP', () => {
  const calls = []; const events = [];
  class Client { solicitar(...args) { calls.push(args); return 'ok'; } }
  safety.installReadOnlyTransport(Client.prototype, get => events.push(get));
  assert.equal(new Client().solicitar('GET', 'items'), 'ok');
  assert.throws(() => new Client().solicitar('POST', 'pedidos', { secreto: 'no enviar' }));
  assert.deepEqual(calls, [['GET', 'items']]); assert.deepEqual(events, [true, false]);
  class Expired { solicitar() { throw new Error('No debe llegar al transporte'); } }
  safety.installReadOnlyTransport(Expired.prototype, () => { throw new Error('Confirmacion vencida'); });
  assert.throws(() => new Expired().solicitar('GET', 'items'), /Confirmacion vencida/);
});
test('identidad MySQL exacta y grant cerrado, sin imprimir hashes de password', () => {
  const identity = { hostname: 'test-db', serverId: 22, port: 3306, database: 'copia', account: 'lector@%' };
  safety.assertDatabase(identity, { ...identity, connectionHost: 'mysql-prueba' }, 'mysql-prueba');
  assert.throws(() => safety.assertDatabase({ ...identity, serverId: 1 }, { ...identity, connectionHost: 'mysql-prueba' }, 'mysql-prueba'));
  const grant = sql => [{ grant: sql }];
  safety.assertGrants(grant('GRANT SELECT ON `copia`.* TO test'), 'copia');
  safety.assertGrants(grant('GRANT INSERT ON `copia`.`ecommerce_usuario` TO test'), 'copia', true);
  for (const sql of ['GRANT ALL PRIVILEGES ON *.* TO test', 'GRANT SELECT ON `produccion`.* TO test',
    'GRANT INSERT ON `copia`.* TO test', 'GRANT SELECT ON `copia`.* TO test WITH GRANT OPTION',
    'GRANT `rol` TO test', 'GRANT SELECT, UPDATE ON `copia`.* TO test']) assert.throws(() => safety.assertGrants(grant(sql), 'copia', true));
  assert.throws(() => safety.assertGrants(grant('GRANT INSERT ON `copia`.`ecommerce_usuario` TO test'), 'copia'));
});
test('GRANT SELECT de bases test acepta escapes exactos y rechaza comodines', () => {
  for (const database of ['mdz3dstore_test','we_tech_back_test']) {
    const escaped = database.replaceAll('_','\\_');
    const grant = scope => [{ grant: `GRANT SELECT ON \`${scope}\`.* TO test` }];
    safety.assertGrants(grant(escaped),database);
    for (const scope of [database, '%', escaped + '%', 'otra\\_base', escaped.replace('\\_','_')]) {
      assert.throws(() => safety.assertGrants(grant(scope),database));
    }
  }
});

test('compara precios textuales, moneda, stock y cobertura sin Number monetario', () => {
  const raw = [{ id: 'TEST', visible: true, esPadre: false, discontinuado: false,
    disponibleWeb: '2', precios: { MINORISTA: { precio: '9007199254740993.01', moneda: 'PES' }, MAYORISTA: { precio: '10.01', moneda: 'PES' } } }];
  const variant = { id: 'TEST', visible: true, stock: 2, precioVtaCotizadoMin: '9007199254740993.01',
    wholesalePrice: '10.01', preciosWg: raw[0].precios };
  const compare = v => safety.comparison(raw, [{ grupo: 'FILAMENTO 3D', variantes: [v] }], 'PES', true);
  assert.equal(compare(variant).priceErrors, 0);
  assert.equal(compare({ ...variant, precioVtaCotizadoMin: '9007199254740992.00' }).priceErrors, 1);
  assert.equal(compare({ ...variant, wholesalePrice: null }).priceErrors, 1);
  assert.equal(compare({ ...variant, stock: 20 }).stockDifferences, 1);
  assert.equal(safety.comparison(raw, [], 'PES').missingMetadata, 1);
  assert.deepEqual(safety.comparison(raw, [], 'PES').missingMetadataSkus, ['TEST']);
});

test('V2 compara el contrato WG sin exigir datos NG ni interpretar oculto como stock cero', () => {
  const raw=[{id:'TEST-V2',visible:false,esPadre:false,discontinuado:false,disponibleWeb:2,precios:{MINORISTA:{precio:'123.4567',moneda:'PES'}}}];
  const products=[{fuente:'WG',lecturaWg:{compraHabilitada:false},variantes:[{id:'TEST-V2',visible:false,stock:2,disponibilidadConfirmada:true,precioVtaCotizadoMin:'123.4567',comercialWg:{precios:raw[0].precios}}]}];
  const result=safety.comparison(raw,{fuente:'WG',productos:products},'PES');
  assert.equal(result.priceErrors,0);assert.equal(result.currencyErrors,0);assert.equal(result.stockDifferences,0);
  products[0].variantes[0].stock=3;assert.equal(safety.comparison(raw,products,'PES').stockDifferences,1);
});
