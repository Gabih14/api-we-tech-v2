// node --test scripts/wg-ensayo-local/diagnostico-wg-prueba.test.mjs  (offline, sin red)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  DESTINO,
  IDENTIDAD,
  RUTA_YO,
  evaluarCertificado,
  evaluarYo,
  huellaCA,
  normalizarHuella,
  verificarServidor,
} from './diagnostico-wg-prueba.mjs';

const SCRIPT = fileURLToPath(new URL('./diagnostico-wg-prueba.mjs', import.meta.url));
const yoOk = { nombre: 'tienda-prueba-2', permisos: ['catalogo', 'pedidos'], origen: 'tienda', empresa: 'principal' };

test('destino, ruta e identidad fijos', () => {
  assert.deepEqual({ ...DESTINO }, { host: '192.168.10.50', port: 8443 });
  assert.equal(RUTA_YO, '/api/servicio/yo');
  assert.ok(Object.isFrozen(IDENTIDAD) && Object.isFrozen(IDENTIDAD.permisos));
});

test('/yo: acepta solo tienda-prueba-2 / tienda / principal / catalogo+pedidos', () => {
  assert.equal(evaluarYo(200, yoOk).ok, true);
  assert.equal(evaluarYo(200, { ...yoOk, permisos: ['pedidos', 'catalogo'] }).ok, true);
  for (const [status, cuerpo] of [
    [200, { ...yoOk, nombre: 'tienda-prueba' }],
    [200, { ...yoOk, nombre: 'tienda' }],
    [200, { ...yoOk, origen: 'otro' }],
    [200, { ...yoOk, empresa: 'otra' }],
    [200, { ...yoOk, empresa: undefined }],
    [200, { ...yoOk, permisos: ['catalogo'] }],
    [200, { ...yoOk, permisos: ['pedidos'] }],
    [200, { ...yoOk, permisos: ['catalogo', 'pedidos', 'admin'] }],
    [200, { ...yoOk, permisos: ['catalogo', 'pedidos', 'pedidos'] }],
    [401, yoOk],
    [302, null],
    [200, '<html>'],
    [200, [yoOk]],
  ])
    assert.equal(evaluarYo(status, cuerpo).ok, false, JSON.stringify([status, cuerpo]));
});

test('/yo: la identidad no se puede ampliar por variables de entorno', () => {
  const fuente = readFileSync(SCRIPT, 'utf8');
  assert.doesNotMatch(fuente, /WG_DIAG_EMPRESA|WG_DIAG_NOMBRE|WG_DIAG_HOST|WG_DIAG_PORT/);
  assert.equal(evaluarYo.length, 2);
});

test('/yo no expone el cuerpo ni campos ajenos', () => {
  const salida = JSON.stringify(evaluarYo(200, { ...yoOk, token: 'secreto', extra: 'privado' }));
  assert.doesNotMatch(salida, /secreto|privado|tienda-prueba-2/);
});

// --- certificados simulados (forma de getPeerCertificate) ---
const certFalso = (hoja, raizSha = 'BB:BB', hasta = 'Dec 31 23:59:59 2099 GMT') => {
  const raiz = { subject: { CN: 'CA' }, issuer: { CN: 'CA' }, valid_to: hasta, fingerprint256: raizSha };
  raiz.issuerCertificate = raiz; // autofirmada: la cadena termina
  return { subject: { CN: 'wg' }, issuer: { CN: 'CA' }, subjectaltname: 'IP Address:192.168.10.50', valid_to: hasta, fingerprint256: hoja, issuerCertificate: raiz };
};
const esp = (extra = {}) => ({ caSha256: 'bbbb', caLocal: 'BBBB', ...extra });

test('certificado: exige CA verificada, huella de CA confirmada, cadena hasta esa CA y vigencia', () => {
  assert.equal(evaluarCertificado(certFalso('AA:01'), true, null, esp()).ok, true);
  assert.equal(evaluarCertificado(certFalso('AA:01'), true, null, esp({ certSha256: 'aa01' })).ok, true);
  for (const [nombre, r] of [
    ['sin verificar', evaluarCertificado(certFalso('AA:01'), false, 'SELF_SIGNED', esp())],
    ['sin huella CA', evaluarCertificado(certFalso('AA:01'), true, null, {})],
    ['CA local distinta', evaluarCertificado(certFalso('AA:01'), true, null, esp({ caLocal: 'CCCC' }))],
    ['cadena termina en otra CA', evaluarCertificado(certFalso('AA:01', 'CC:CC'), true, null, esp())],
    ['hoja distinta', evaluarCertificado(certFalso('AA:02'), true, null, esp({ certSha256: 'aa01' }))],
    ['vencido', evaluarCertificado(certFalso('AA:01', 'BB:BB', 'Jan 1 00:00:00 2020 GMT'), true, null, esp())],
  ])
    assert.equal(r.ok, false, nombre);
  assert.equal(evaluarCertificado(certFalso('AA:01'), true, null, esp()).cadena.length, 2);
});

// --- certificados reales generados con openssl en un temporal ---
const hayOpenssl = spawnSync('openssl', ['version']).status === 0;

function generar(dir, nombre, san, firmaCon) {
  const k = join(dir, `${nombre}.key`);
  const c = join(dir, `${nombre}.crt`);
  const o = (args) => execFileSync('openssl', args, { stdio: 'ignore' });
  if (!firmaCon) {
    o(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '2', '-subj', `/CN=${nombre}`,
      '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign']);
  } else {
    const csr = join(dir, `${nombre}.csr`);
    const ext = join(dir, `${nombre}.ext`);
    writeFileSync(ext, `subjectAltName=${san}\nbasicConstraints=CA:FALSE\n`);
    o(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', csr, '-subj', `/CN=${nombre}`]);
    o(['x509', '-req', '-in', csr, '-CA', firmaCon.c, '-CAkey', firmaCon.k, '-CAcreateserial', '-out', c, '-days', '1', '-extfile', ext]);
  }
  return { k, c, pem: readFileSync(c) };
}
const legado = (pem) => new X509Certificate(pem).toLegacyObject();
const encadenar = (hojaPem, caPem) => {
  const hoja = legado(hojaPem);
  const ca = legado(caPem);
  ca.issuerCertificate = ca;
  hoja.issuerCertificate = ca;
  return hoja;
};

test('huella de CA y verificacion previa al envio de la llave con certificados reales', { skip: !hayOpenssl }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'wgdiag-'));
  try {
    const ca = generar(dir, 'ca', null, null);
    const otraCa = generar(dir, 'otra', null, null);
    const wg = generar(dir, 'wg', 'IP:192.168.10.50', ca);
    const ajeno = generar(dir, 'ajeno', 'IP:192.168.10.51', ca);
    const falsa = generar(dir, 'falsa', 'IP:192.168.10.50', otraCa);
    const sha = huellaCA(ca.pem);
    assert.equal(sha, normalizarHuella(new X509Certificate(ca.pem).fingerprint256));
    assert.equal(huellaCA(wg.pem), null, 'un certificado de servidor no sirve como CA');
    assert.equal(huellaCA('no es pem'), null);
    const esperado = { caSha256: sha, caLocal: sha };

    assert.equal(verificarServidor(DESTINO.host, encadenar(wg.pem, ca.pem), esperado), undefined);
    assert.ok(verificarServidor(DESTINO.host, encadenar(ajeno.pem, ca.pem), esperado), 'SAN de otro host');
    assert.ok(verificarServidor(DESTINO.host, encadenar(falsa.pem, otraCa.pem), esperado), 'otra CA');
    assert.ok(
      verificarServidor(DESTINO.host, encadenar(wg.pem, ca.pem), { ...esperado, caLocal: huellaCA(otraCa.pem) }),
      'CA local cambiada',
    );
    assert.ok(
      verificarServidor(DESTINO.host, encadenar(wg.pem, ca.pem), { ...esperado, certSha256: 'AA' }),
      'hoja distinta a la confirmada',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('el script solo hace GET a /api/servicio/yo, con TLS verificado y sin seguir redirecciones', () => {
  const fuente = readFileSync(SCRIPT, 'utf8');
  assert.doesNotMatch(fuente, /method: '(POST|PUT|PATCH|DELETE)'/);
  assert.match(fuente, /path: RUTA_YO/);
  assert.match(fuente, /rejectUnauthorized: true, \/\/ \/yo/);
  assert.match(fuente, /checkServerIdentity: \(host, cert\) => verificarServidor/);
  assert.doesNotMatch(fuente, /pedidos\/|cobro|factura\b|location/i);
});

const correr = (args, env = {}, input) =>
  spawnSync(process.execPath, args, {
    input,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
    timeout: 15000,
  });

test('sin CA ni huella no conecta y no imprime la llave (archivo y stdin)', () => {
  const env = { WG_DIAG_TOKEN: 'llave-secreta-xyz' };
  for (const r of [
    correr([SCRIPT, 'yo'], env),
    correr(['--input-type=module', '-', 'yo'], env, readFileSync(SCRIPT, 'utf8')),
  ]) {
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, /"ok": false/);
    assert.doesNotMatch(r.stdout + r.stderr, /llave-secreta-xyz/);
  }
});

test('rechaza sesiones que desactivan TLS o desvian el trafico', () => {
  for (const v of ['NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY']) {
    const r = correr([SCRIPT, 'yo'], { [v]: '0' });
    assert.equal(r.status, 2, v);
    assert.equal(r.stdout, '');
  }
  assert.equal(correr([SCRIPT, 'constructor']).status, 2);
});
