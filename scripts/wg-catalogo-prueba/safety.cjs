const fs = require('node:fs');
const path = require('node:path');

const FLAGS = Object.freeze({ APP_ENV: 'test', ERP_SOLO_LECTURA: 'true',
  WG_LECTURAS_ACTIVAS: 'true', WG_API_ACTIVA: 'false', WG_DESPACHO_ACTIVO: 'false',
  TIENDA_MANTENIMIENTO: 'true', WG_PAUSA: 'false' });

function assertEnvironment(env) {
  for (const [name, expected] of Object.entries(FLAGS)) {
    if (String(env[name]) !== expected) throw new Error('Configuracion de prueba no conforme');
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || env.PORT !== '3000' ||
      !['false', 'true'].includes(env.CATALOGO_AUTH_ME) ||
      !env.WG_CA_CERT || path.posix.dirname(env.WG_CA_CERT) !== '/run/private' ||
      !/^[A-Z][A-Z0-9_-]{0,15}$/.test(env.WG_CATALOGO_MONEDA || '')) throw new Error('Configuracion no conforme');
  const url = new URL(env.WG_API_URL);
  if (url.origin !== 'https://192.168.10.50:8443' || url.username || url.password ||
      url.search || url.hash || !['', '/', '/api/servicio', '/api/servicio/'].includes(url.pathname)) {
    throw new Error('Destino WG no autorizado');
  }
  if (env.FRONTEND_URL !== 'http://localhost:5174' || env.ALLOWED_ORIGINS !== 'http://localhost:5174') {
    throw new Error('Origen frontend de prueba no conforme');
  }
}

function readSecret(env, name) {
  const file = env[`${name}_FILE`];
  if (!file || !path.isAbsolute(file) || path.posix.dirname(file) !== '/run/private') throw new Error('Falta archivo privado');
  const value = fs.readFileSync(file, 'utf8').trim();
  if (!value || /[\r\n]/.test(value)) throw new Error('Credencial privada invalida');
  return value;
}

function readAttestation(env, now = Date.now()) {
  const file = env.CATALOGO_CONFIRMACION_FILE;
  if (!file || path.posix.dirname(file) !== '/run/private') throw new Error('Falta confirmacion privada');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  assertAttestation(record, now);
  return record;
}

function assertAttestation(record, now) {
  const expires = Date.parse(record.expiresAt);
  if (record.environment !== 'PRUEBA' || record.confirmedByWG !== true ||
      !Number.isFinite(expires) || expires <= now || expires > now + 7 * 86400_000 ||
      expires >= Date.parse('2027-01-01T00:00:00-03:00') || !record.databases?.erp || !record.databases?.back) {
    throw new Error('Confirmacion vencida o incompleta');
  }
}

function assertWho(body) {
  if (body?.nombre !== 'tienda-prueba' || body?.origen !== 'tienda' || body?.empresa !== 'principal' ||
      !Array.isArray(body.permisos) || !body.permisos.includes('catalogo')) throw new Error('Identidad WG no conforme');
}

function allowedRequest(method, rawUrl, allowAuthMe = false) {
  if (!['GET', 'OPTIONS'].includes(method)) return false;
  const pathname = new URL(rawUrl, 'http://localhost').pathname.replace(/\/+$/, '');
  return ['/stk-item/catalogo', '/stk-item/catalogo/mayorista', '/stk-item/atributos/facetas',
    '/colors', '/color-groups'].includes(pathname) ||
    (allowAuthMe && pathname === '/auth/me');
}

function assertDatabase(actual, expected, host) {
  if (!expected || expected.connectionHost !== host ||
      String(actual.hostname) !== String(expected.hostname) ||
      String(actual.serverId) !== String(expected.serverId) ||
      String(actual.port) !== String(expected.port) || actual.database !== expected.database ||
      actual.account !== expected.account) throw new Error('Identidad MySQL no conforme');
}

function assertGrants(rows, database, allowRegistration = false) {
  for (const row of rows) for (const sql of Object.values(row)) {
    // SHOW GRANTS puede incluir hashes de password: nunca registrarlo ni devolverlo.
    if (typeof sql !== 'string' || /WITH GRANT OPTION/i.test(sql)) throw new Error('Permisos no conformes');
    const match = /^GRANT (.+?) ON (.+?) TO /i.exec(sql);
    if (!match) throw new Error('Roles/permisos no verificables');
    const permissions = match[1].split(',').map(p => p.trim().toUpperCase());
    const scope = match[2].replaceAll('`', '');
    // En GRANT de schema, _ y % sin escape son comodines (partial_revokes=OFF).
    // Comparar contra el patron literal escapado; nunca quitar todos los escapes.
    const literalDatabase = database.replace(/[\\_%]/g, character => '\\' + character);
    const schemaScope = `${literalDatabase}.*`;
    const registrationScope = `${database}.ecommerce_usuario`;
    if (permissions.length === 1 && permissions[0] === 'USAGE' && scope === '*.*') continue;
    if (scope !== schemaScope && scope !== registrationScope) throw new Error('Permisos fuera de copia');
    if (permissions.some(p => p !== 'SELECT' &&
        !(allowRegistration && scope === registrationScope && p === 'INSERT'))) {
      throw new Error('Escrituras MySQL no autorizadas');
    }
  }
}

function comparison(raw, products, currency, wholesale = false) {
  if (products?.fuente === 'WG') products = products.productos;
  if (!Array.isArray(products)) throw new Error('Catalogo backend invalido');
  const rows = new Map(raw.map(item => [item.id, item]));
  const seen = new Set();
  const result = { variants: 0, visible: 0, missingMetadata: 0, absentInWG: 0,
    priceErrors: 0, currencyErrors: 0, stockDifferences: 0, samples: [] };
  for (const product of products) {
    if (!Array.isArray(product.variantes)) throw new Error('Variantes invalidas');
    for (const variant of product.variantes) {
      if (seen.has(variant.id)) throw new Error('SKU repetido en backend');
      seen.add(variant.id); result.variants++;
      const remote = rows.get(variant.id);
      if (!remote) {
        result.absentInWG++;
        if (variant.visible || variant.stock !== 0 || variant.precioVtaCotizadoMin !== null) result.priceErrors++;
        continue;
      }
      if (product.fuente === 'WG') {
        const price = remote.precios?.MINORISTA;
        const expected = price?.moneda === currency ? price.precio : null;
        const publicable = remote.visible && !remote.esPadre && !remote.discontinuado && expected !== null && Number(expected) > 0;
        if (variant.precioVtaCotizadoMin !== expected || variant.visible !== publicable) result.priceErrors++;
        if (variant.visible) result.visible++;
        if (variant.comercialWg?.precios?.MINORISTA?.moneda !== price?.moneda) result.currencyErrors++;
        if (Number(remote.disponibleWeb) !== variant.stock || variant.disponibilidadConfirmada !== true) result.stockDifferences++;
        if (product.lecturaWg?.compraHabilitada !== false) result.priceErrors++;
        if (wholesale && variant.wholesalePrice != null && (variant.wholesalePrice !== remote.precios?.MAYORISTA?.precio || remote.precios?.MAYORISTA?.moneda !== currency)) result.priceErrors++;
        continue;
      }
      if (!variant.visible) {
        if (variant.stock !== 0 || variant.precioVtaCotizadoMin !== null) result.priceErrors++;
        continue;
      }
      result.visible++;
      const price = remote.precios?.MINORISTA;
      if (!price || price.precio !== variant.precioVtaCotizadoMin || remote.esPadre || remote.discontinuado || !remote.visible) result.priceErrors++;
      if (price?.moneda !== currency || variant.preciosWg?.MINORISTA?.moneda !== price?.moneda) result.currencyErrors++;
      if (Number(remote.disponibleWeb) !== variant.stock) {
        result.stockDifferences++;
        if (result.samples.length < 10) result.samples.push(variant.id);
      }
      if (wholesale && variant.wholesalePrice != null &&
          (variant.wholesalePrice !== remote.precios?.MAYORISTA?.precio || remote.precios?.MAYORISTA?.moneda !== currency)) result.priceErrors++;
      if (wholesale && ['FILAMENTO 3D', 'FILAMENTOS'].includes(product.grupo) &&
          remote.precios?.MAYORISTA?.moneda === currency &&
          variant.wholesalePrice !== remote.precios.MAYORISTA.precio) result.priceErrors++;
    }
  }
  const missing = raw.filter(item => !item.esPadre && item.visible && !item.discontinuado && !seen.has(item.id));
  result.missingMetadata = missing.length;
  result.missingMetadataSkus = missing.map(item => item.id);
  return result;
}

function installReadOnlyTransport(prototype, record) {
  const original = prototype.solicitar;
  if (typeof original !== 'function') throw new Error('Transporte no verificable');
  prototype.solicitar = function(method, ...args) {
    record(method === 'GET');
    if (method !== 'GET') throw new Error('Escritura WG bloqueada');
    return original.call(this, method, ...args);
  };
}

module.exports = { FLAGS, assertEnvironment, readSecret, readAttestation, assertWho,
  allowedRequest, assertDatabase, assertGrants, comparison, installReadOnlyTransport, assertAttestation };
