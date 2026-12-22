// Diagnostico de SOLO LECTURA del destino WG PRUEBA. No reserva, no cobra, no escribe.
//
//   node scripts/wg-ensayo-local/diagnostico-wg-prueba.mjs tcp
//   node scripts/wg-ensayo-local/diagnostico-wg-prueba.mjs tls     (sin token)
//   node scripts/wg-ensayo-local/diagnostico-wg-prueba.mjs yo      (GET /api/servicio/yo)
//
// Sin copiar archivos al equipo remoto (p. ej. desde el servidor autorizado):
//   node --input-type=module - yo < diagnostico-wg-prueba.mjs
//
// Variables (cargarlas en una sesion privada; nunca como argumentos):
//   WG_DIAG_CA_CERT          ruta a la CA de WG PRUEBA (obligatoria para tls y yo)
//   WG_DIAG_CA_SHA256        huella SHA-256 de esa CA confirmada por WG (obligatoria)
//   WG_DIAG_CERT_SHA256      huella SHA-256 del certificado del servidor (opcional;
//                            si se informa debe coincidir)
//   WG_DIAG_TOKEN_FILE       archivo con la llave tienda-prueba-2 (preferido), o
//   WG_DIAG_TOKEN            la llave en la sesion (solo para `yo`)
//
// Identidad aceptada: exclusivamente tienda-prueba-2 / origen tienda / empresa
// principal / permisos exactamente catalogo y pedidos. No es configurable.
//
// Salida: JSON sanitizado. Nunca imprime la llave ni cuerpos crudos.
// Codigo de salida 0 = todo verificado, 1 = bloqueado, 2 = uso incorrecto.

import { connect as tcpConnect } from 'node:net';
import { checkServerIdentity, connect as tlsConnect } from 'node:tls';
import { request } from 'node:https';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Destino fijo: este script no acepta otro host ni puerto. */
export const DESTINO = Object.freeze({ host: '192.168.10.50', port: 8443 });
export const RUTA_YO = '/api/servicio/yo';
/** Identidad autorizada (decision operativa 22/12/2026). */
export const IDENTIDAD = Object.freeze({
  nombre: 'tienda-prueba-2',
  origen: 'tienda',
  empresa: 'principal',
  permisos: Object.freeze(['catalogo', 'pedidos']),
});
const TIMEOUT_MS = 5000;
const MAX_BODY = 64 * 1024;

export const normalizarHuella = (v) =>
  typeof v === 'string' ? v.replace(/[^a-fA-F0-9]/g, '').toUpperCase() : '';

/** Evalua el cuerpo de /yo sin exponerlo. */
export function evaluarYo(status, cuerpo) {
  const yo = cuerpo && typeof cuerpo === 'object' && !Array.isArray(cuerpo) ? cuerpo : {};
  const permisos = Array.isArray(yo.permisos) ? yo.permisos : [];
  const r = {
    http: status,
    nombre: yo.nombre === IDENTIDAD.nombre,
    origen: yo.origen === IDENTIDAD.origen,
    empresa: yo.empresa === IDENTIDAD.empresa,
    permisoCatalogo: permisos.includes('catalogo'),
    permisoPedidos: permisos.includes('pedidos'),
    // Un permiso de mas o repetido tambien bloquea: la llave debe ser minima.
    permisosExtra: permisos.filter((p) => !IDENTIDAD.permisos.includes(p)).length,
    permisosRepetidos: permisos.length !== new Set(permisos).size,
  };
  r.ok =
    status === 200 &&
    r.nombre &&
    r.origen &&
    r.empresa &&
    r.permisoCatalogo &&
    r.permisoPedidos &&
    r.permisosExtra === 0 &&
    !r.permisosRepetidos;
  return r;
}

/** Huella SHA-256 de la CA local; null si el archivo no es un certificado CA. */
export function huellaCA(pem) {
  try {
    const x = new X509Certificate(pem);
    return x.ca ? normalizarHuella(x.fingerprint256) : null;
  } catch {
    return null;
  }
}

function cadenaDe(cert) {
  const cadena = [];
  const vistos = new Set();
  for (let c = cert; c && c.fingerprint256 && !vistos.has(c.fingerprint256); c = c.issuerCertificate) {
    vistos.add(c.fingerprint256);
    cadena.push({
      sujeto: c.subject?.CN ?? null,
      emisor: c.issuer?.CN ?? null,
      san: c.subjectaltname ?? null,
      desde: c.valid_from,
      hasta: c.valid_to,
      sha256: c.fingerprint256,
    });
  }
  return cadena;
}

/**
 * Resume la cadena presentada y exige: verificacion con la CA local, que esa CA
 * tenga la huella confirmada, que la cadena termine en ella y vigencia. La huella
 * del certificado del servidor solo se compara si se informa.
 */
export function evaluarCertificado(cert, autorizado, errorAutorizacion, esperado = {}) {
  const cadena = cadenaDe(cert);
  const caEsperada = normalizarHuella(esperado.caSha256);
  const hojaEsperada = normalizarHuella(esperado.certSha256);
  const raiz = cadena.at(-1);
  const r = {
    verificadoConCA: autorizado === true,
    errorTLS: autorizado ? null : String(errorAutorizacion ?? 'sin CA'),
    caLocalConfirmada: caEsperada ? esperado.caLocal === caEsperada : null,
    cadenaTerminaEnCA:
      caEsperada && cadena.length > 1 ? normalizarHuella(raiz?.sha256) === caEsperada : false,
    huellaServidor: hojaEsperada ? normalizarHuella(cadena[0]?.sha256) === hojaEsperada : null,
    vigente: cadena[0] ? Date.parse(cadena[0].hasta) > Date.now() : false,
    cadena,
  };
  r.ok =
    r.verificadoConCA &&
    r.caLocalConfirmada === true &&
    r.cadenaTerminaEnCA &&
    r.huellaServidor !== false &&
    r.vigente;
  return r;
}

/** Usado como checkServerIdentity: corta ANTES de enviar la llave si algo no coincide. */
export function verificarServidor(host, cert, esperado) {
  const error = checkServerIdentity(host, cert);
  if (error) return error;
  const r = evaluarCertificado(cert, true, null, esperado);
  if (!r.ok) return new Error('certificado o CA no coinciden con las huellas confirmadas');
  return undefined;
}

function tcp() {
  return new Promise((resolve) => {
    const inicio = Date.now();
    const s = tcpConnect({ ...DESTINO, timeout: TIMEOUT_MS });
    const fin = (r) => {
      s.destroy();
      resolve({ paso: 'tcp', destino: `${DESTINO.host}:${DESTINO.port}`, ms: Date.now() - inicio, ...r });
    };
    s.once('connect', () => fin({ ok: true }));
    s.once('timeout', () => fin({ ok: false, error: 'timeout' }));
    s.once('error', (e) => fin({ ok: false, error: e.code ?? 'error' }));
  });
}

/** CA local + huellas esperadas; null si falta algo obligatorio. */
function confianza() {
  const ruta = process.env.WG_DIAG_CA_CERT;
  const caSha256 = process.env.WG_DIAG_CA_SHA256;
  if (!ruta || !normalizarHuella(caSha256)) return null;
  const ca = readFileSync(ruta);
  return {
    ca,
    esperado: { caSha256, caLocal: huellaCA(ca), certSha256: process.env.WG_DIAG_CERT_SHA256 },
  };
}

function tls() {
  const c = confianza();
  if (!c) return Promise.resolve({ paso: 'tls', ok: false, error: 'faltan WG_DIAG_CA_CERT o WG_DIAG_CA_SHA256' });
  return new Promise((resolve) => {
    // Se observa la cadena aunque no valide, para informar el motivo; no se
    // envia ningun byte de aplicacion y el resultado queda ok=false.
    const s = tlsConnect({ ...DESTINO, ca: c.ca, rejectUnauthorized: false, timeout: TIMEOUT_MS });
    const fin = (r) => {
      s.destroy();
      resolve({ paso: 'tls', ...r });
    };
    s.once('secureConnect', () => {
      const cert = s.getPeerCertificate(true);
      const identidad = checkServerIdentity(DESTINO.host, cert);
      const r = evaluarCertificado(cert, s.authorized, s.authorizationError, c.esperado);
      fin({
        protocolo: s.getProtocol(),
        ...r,
        sanCoincideConDestino: !identidad,
        ok: r.ok && !identidad,
      });
    });
    s.once('timeout', () => fin({ ok: false, error: 'timeout' }));
    s.once('error', (e) => fin({ ok: false, error: e.code ?? 'error' }));
  });
}

function leerToken() {
  const archivo = process.env.WG_DIAG_TOKEN_FILE;
  const valor = archivo ? readFileSync(archivo, 'utf8') : process.env.WG_DIAG_TOKEN;
  const token = valor?.trim();
  return token && /^[\x21-\x7e]+$/.test(token) ? token : null;
}

function yo() {
  const c = confianza();
  const token = leerToken();
  if (!c || !token)
    return Promise.resolve({ paso: 'yo', ok: false, error: 'faltan CA, huella de CA o llave' });
  if (c.esperado.caLocal !== normalizarHuella(c.esperado.caSha256))
    return Promise.resolve({ paso: 'yo', ok: false, error: 'la CA local no coincide con la huella confirmada' });
  return new Promise((resolve) => {
    const req = request(
      {
        ...DESTINO,
        method: 'GET', // unico metodo; ruta fija
        path: RUTA_YO,
        ca: c.ca,
        rejectUnauthorized: true, // /yo nunca viaja sin TLS verificado
        checkServerIdentity: (host, cert) => verificarServidor(host, cert, c.esperado),
        agent: false,
        headers: { Accept: 'application/json', 'X-Wetech-Service-Token': token },
        timeout: TIMEOUT_MS,
      },
      (res) => {
        let crudo = '';
        res.setEncoding('utf8');
        res.on('data', (d) => {
          crudo += d;
          if (crudo.length > MAX_BODY) req.destroy(new Error('respuesta demasiado grande'));
        });
        res.on('end', () => {
          let cuerpo = null;
          try {
            cuerpo = JSON.parse(crudo);
          } catch {
            /* HTML de un proxy u otro: no se imprime */
          }
          // Sin seguir redirecciones: un 3xx queda como fallo.
          resolve({ paso: 'yo', ...evaluarYo(res.statusCode, cuerpo) });
        });
      },
    );
    req.once('timeout', () => req.destroy(new Error('timeout')));
    req.once('error', (e) => resolve({ paso: 'yo', ok: false, error: e.code ?? e.message }));
    req.end();
  });
}

const PASOS = { tcp, tls, yo };

async function main() {
  const paso = process.argv[2];
  if (!Object.hasOwn(PASOS, paso)) {
    console.error('uso: diagnostico-wg-prueba.mjs tcp|tls|yo');
    process.exitCode = 2;
    return;
  }
  for (const v of ['NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_DEBUG', 'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'https_proxy'])
    if (process.env[v]) {
      console.error(`Quitar ${v} de la sesion antes de diagnosticar.`);
      process.exitCode = 2;
      return;
    }
  const r = await PASOS[paso]();
  console.log(JSON.stringify(r, null, 2));
  process.exitCode = r.ok ? 0 : 1;
}

// Archivo (`node diagnostico-wg-prueba.mjs yo`) o entrada estandar (`node --input-type=module - yo`).
const directo = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (directo || process.argv[1] === '-') await main();
