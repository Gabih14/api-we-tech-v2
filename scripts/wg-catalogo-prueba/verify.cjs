const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const safety = require('./safety.cjs');

const WG = 'https://192.168.10.50:8443';
const BACKEND = 'http://127.0.0.1:3000';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function getJson(url, headers, ca) {
  if (!((url.origin === WG && ['/api/servicio/yo', '/api/servicio/items'].includes(url.pathname)) ||
        (url.origin === BACKEND && ['/stk-item/catalogo', '/stk-item/catalogo/mayorista'].includes(url.pathname)))) {
    throw new Error('Destino fuera de alcance');
  }
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      method: 'GET', headers, ca, rejectUnauthorized: true,
    }, res => {
      let bytes = 0; const chunks = [];
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 32 * 1024 * 1024) res.destroy(new Error('Respuesta demasiado grande'));
        else chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, ms: Math.round(performance.now() - start),
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch { reject(new Error('Respuesta no JSON')); }
      });
    });
    req.setTimeout(url.origin === WG ? 5000 : 30000, () => req.destroy(new Error('Timeout')));
    req.on('error', reject); req.end();
  });
}

function changed(before, after) {
  const map = new Map(after.map(item => [item.id, JSON.stringify([item.disponibleWeb, item.precios])]));
  return before.filter(item => map.get(item.id) !== JSON.stringify([item.disponibleWeb, item.precios])).length +
    Math.max(0, after.length - before.length);
}

function contractEvidence(items, lista) {
  const { mapearItemCatalogoWg } = require('../../dist/src/erp/wg/wg-catalogo.mapper');
  const result = { rejectedRows: 0, currencies: [...new Set(items.map(item => item.precios?.[lista]?.moneda)
    .filter(value => typeof value === 'string' && /^[A-Z0-9_-]{1,16}$/.test(value)))], samples: [] };
  const type = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  for (const item of items) {
    try { mapearItemCatalogoWg(item); }
    catch {
      result.rejectedRows++;
      if (result.samples.length < 5) result.samples.push({
        sku: typeof item.id === 'string' ? item.id.slice(0, 128) : 'ID_INVALIDO',
        types: Object.fromEntries(['visible', 'esPadre', 'discontinuado', 'padre', 'disponibleWeb', 'precios'].map(key => [key, type(item[key])])),
        priceType: type(item.precios?.[lista]?.precio), currencyType: type(item.precios?.[lista]?.moneda),
      });
    }
  }
  return result;
}

async function run() {
  if (process.argv.slice(2).join(' ') !== '--wg-prueba') throw new Error('Requiere ejecucion explicita');
  safety.assertEnvironment(process.env);
  const confirmation = safety.readAttestation(process.env);
  const token = safety.readSecret(process.env, 'WG_API_TOKEN');
  const api = safety.readSecret(process.env, 'API_TOKEN');
  // Sesion real, de corta vigencia; no se sustituye el guard ni se decodifica para autorizar.
  const session = safety.readSecret(process.env, 'CLERK_SESSION_TOKEN');
  const regular = process.env.CLERK_REGULAR_SESSION_TOKEN_FILE
    ? safety.readSecret(process.env, 'CLERK_REGULAR_SESSION_TOKEN') : undefined;
  const ca = fs.readFileSync(process.env.WG_CA_CERT);
  const report = { source: 'WG_PRUEBA_GET_REAL', started: new Date().toISOString(),
    state: 'PENDIENTE', directGets: 0, backendGets: 0, tests: {} };
  const telemetry = () => JSON.parse(fs.readFileSync('/evidence/telemetry.json', 'utf8'));
  const startCount = telemetry().upstreamGets;
  const wgGet = async route => {
    if (++report.directGets > 200) throw new Error('Presupuesto de solicitudes agotado');
    await sleep(200);
    safety.assertAttestation(confirmation, Date.now());
    const response = await getJson(new URL(route, WG), { 'X-Wetech-Service-Token': token }, ca);
    if (response.status !== 200) {
      report.tests.wgFailure = { status: response.status };
      throw new Error('WG rechazo GET: no reintentar automaticamente');
    }
    return response;
  };
  const backendGet = async (route, credential, expected = 200) => {
    report.backendGets++;
    const response = await getJson(new URL(route, BACKEND), credential ? { Authorization: `Bearer ${credential}` } : {});
    if (response.status !== expected) {
      report.tests.backendFailure = { status: response.status, expected };
      throw new Error('Backend rechazo consulta');
    }
    return response;
  };
  const pages = async lista => {
    const items = []; const ids = new Set(); let total;
    for (let p = 1; p <= 50; p++) {
      const { body } = await wgGet(`/api/servicio/items?lista=${lista}&pagina=${p}&porPagina=200`);
      if (!Number.isSafeInteger(body.total) || body.total < 0 || body.total > 10000 ||
          body.pagina !== p || body.porPagina !== 200 || !Array.isArray(body.items) ||
          body.items.length > 200 || (total !== undefined && total !== body.total)) throw new Error('Paginacion real no conforme');
      total = body.total;
      for (const item of body.items) {
        if (typeof item.id !== 'string' || ids.has(item.id)) throw new Error('SKU invalido/duplicado');
        ids.add(item.id); items.push(item);
      }
      if (items.length === total) return items;
      if (items.length > total || body.items.length < 200) throw new Error('Paginacion incompleta');
    }
    throw new Error('Limite de paginas');
  };
  try {
    safety.assertWho((await wgGet('/api/servicio/yo')).body);
    report.tests.identity = 'COINCIDE_CON_TIENDA_PRUEBA';
    const raw = await pages('MINORISTA');
    report.tests.retailContract = contractEvidence(raw, 'MINORISTA');
    const coldCount = telemetry().upstreamGets;
    const cold = await backendGet('/stk-item/catalogo', api);
    const loadedCount = telemetry().upstreamGets;
    const warm = await backendGet('/stk-item/catalogo', api);
    report.tests.retailCache = { coldMs: cold.ms, warmMs: warm.ms,
      coldUpstreamGets: loadedCount - coldCount, warmUpstreamGets: telemetry().upstreamGets - loadedCount,
      expectedPages: Math.max(1, Math.ceil(raw.length / 200)) };
    const after = await pages('MINORISTA');
    report.tests.retail = safety.comparison(raw, cold.body, process.env.WG_CATALOGO_MONEDA);
    report.tests.retail.changesDuringRead = changed(raw, after);
    report.tests.retail.snapshotHash = createHash('sha256').update(JSON.stringify(raw.map(item =>
      [item.id, item.precios?.MINORISTA, item.disponibleWeb]))).digest('hex');

    await backendGet('/stk-item/catalogo/mayorista', undefined, 401);
    report.tests.wholesaleAnonymous = 401;
    const wholesale = await pages('MAYORISTA');
    report.tests.wholesaleContract = contractEvidence(wholesale, 'MAYORISTA');
    const authorized = await backendGet('/stk-item/catalogo/mayorista', session);
    if (!Array.isArray(authorized.body.products) || !(authorized.body.minimumPurchaseKg > 0)) throw new Error('Envoltorio mayorista invalido');
    const wholesaleAfter = await pages('MAYORISTA');
    const byId = new Map(wholesale.map(item => [item.id, item]));
    const combined = after.map(item => ({ ...item, precios: { ...item.precios,
      ...(byId.get(item.id)?.precios?.MAYORISTA ? { MAYORISTA: byId.get(item.id).precios.MAYORISTA } : {}) } }));
    report.tests.wholesale = safety.comparison(combined, authorized.body.products, process.env.WG_CATALOGO_MONEDA, true);
    report.tests.wholesale.changesDuringRead = changed(wholesale, wholesaleAfter);
    if (regular) {
      await backendGet('/stk-item/catalogo/mayorista', regular, 403);
      report.tests.wholesaleRegular = 403;
    } else report.tests.wholesaleRegular = 'PENDIENTE_SESION_REAL_SIN_PERMISO';

    await sleep(31_000);
    const expiredCount = telemetry().upstreamGets;
    const concurrent = await Promise.all([backendGet('/stk-item/catalogo', api), backendGet('/stk-item/catalogo', api)]);
    report.tests.expiredCache = { upstreamGets: telemetry().upstreamGets - expiredCount,
      ms: concurrent.map(r => r.ms), expectedPages: Math.max(1, Math.ceil(raw.length / 200)) };
    const current = await pages('MINORISTA');
    report.tests.expiredComparison = safety.comparison(current, concurrent[0].body, process.env.WG_CATALOGO_MONEDA);
    report.automaticChecksPassed =
      [report.tests.retail, report.tests.wholesale, report.tests.expiredComparison].every(result =>
        result.visible > 0 && result.priceErrors === 0 && result.currencyErrors === 0 && result.stockDifferences === 0) &&
      report.tests.retail.changesDuringRead === 0 && report.tests.wholesale.changesDuringRead === 0 &&
      report.tests.retailCache.coldUpstreamGets === report.tests.retailCache.expectedPages &&
      report.tests.retailCache.warmUpstreamGets === 0 &&
      report.tests.retailCache.coldMs < 30000 && report.tests.retailCache.warmMs < 5000 &&
      report.tests.expiredCache.upstreamGets === report.tests.expiredCache.expectedPages &&
      telemetry().upstreamNonGetsBlocked === 0;
    report.completedAutomatic = true;
    // La aprobacion visual, cobertura comercial y confirmacion WG son humanas.
    report.state = 'RESULTADOS_REALES_OBTENIDOS_PENDIENTES_DE_REVISION';
  } finally {
    report.backendUpstreamGets = telemetry().upstreamGets - startCount;
    report.upstreamNonGetsBlocked = telemetry().upstreamNonGetsBlocked;
    report.finished = new Date().toISOString();
    let serialized = JSON.stringify(report, null, 2);
    for (const secret of [token, api, session, regular].filter(Boolean)) {
      serialized = serialized.replaceAll(JSON.stringify(secret).slice(1, -1), '[redactado]');
    }
    fs.writeFileSync('/evidence/catalogo-real.json', serialized, { mode: 0o600 });
  }
  console.log('Evidencia saneada en /evidence/catalogo-real.json. No implica aprobacion.');
  if (!report.automaticChecksPassed) process.exitCode = 1;
}

if (require.main === module) run().catch(() => {
  console.error('Validacion real incompleta: revisar configuracion, sesion, evidencia y acceso. No se imprimen excepciones ni cuerpos.');
  process.exitCode = 1;
});
