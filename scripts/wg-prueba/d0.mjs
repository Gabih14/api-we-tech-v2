// Herramienta independiente: no importa Nest, TypeORM, .env ni el cliente productivo.
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const kind = (value) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;

// Lista cerrada: nunca imprime el cuerpo, IDs, importes, credenciales ni mensajes remotos.
export function evidence(status, body) {
  const fields = ['pedido', 'estado', 'caminoViejo', 'factura', 'saldo', 'notaCredito',
    'reemplazaA', 'cobro', 'reservaVence', 'reservaMinutos', 'reservaVencida',
    'pagoAVerificar', 'plataARevisar', 'permisos', 'origen', 'token', 'detalle'];
  const shape = Object.fromEntries(fields.filter((field) => Object.hasOwn(body ?? {}, field))
    .map((field) => [field, kind(body[field])]));
  const factura = object(body?.factura) ? body.factura : {};
  const permissions = Array.isArray(body?.permisos) ? body.permisos : [];
  return {
    http: status,
    forma: shape,
    historico: body?.caminoViejo === true,
    facturaPresente: object(body?.factura),
    facturaForma: Object.fromEntries(['tipo', 'comprobante', 'total'].filter((f) => Object.hasOwn(factura, f))
      .map((f) => [f, kind(factura[f])])),
    saldoPresente: body?.saldo !== undefined && body.saldo !== null,
    reemplazoPresente: body?.reemplazaA !== undefined && body.reemplazaA !== null,
    origenTienda: body?.origen === 'tienda',
    permisosCatalogoYPedidos: permissions.includes('catalogo') && permissions.includes('pedidos'),
    rechazoHistorico: status === 404 && body?.detalle?.caminoViejo === true,
    pagoGuardado: body?.detalle?.pagoGuardado === true,
  };
}

export function getJson(url, { ca, token } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'GET', ca, rejectUnauthorized: true,
      headers: { Accept: 'application/json', ...(token ? { 'X-Wetech-Service-Token': token } : {}) },
      signal: AbortSignal.timeout(5000),
    }, (res) => {
      // Ninguna redirección se sigue, ni siquiera al mismo host.
      if (res.statusCode >= 300 && res.statusCode < 400) {
        res.resume(); reject(new Error('Redirección rechazada')); return;
      }
      let size = 0;
      const chunks = [];
      res.on('error', () => reject(new Error('Lectura incompleta')));
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > 1024 * 1024) { res.destroy(); reject(new Error('Respuesta demasiado grande')); }
        else chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          if (!String(res.headers['content-type']).toLowerCase().includes('application/json')) throw new Error();
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!object(body)) throw new Error();
          resolve({ status: res.statusCode, body });
        } catch { reject(new Error('JSON no verificable')); }
      });
    });
    req.on('error', () => reject(new Error('Error de red, TLS o timeout')));
    req.end();
  });
}

export async function run(args, env, request = getJson, read = readFileSync) {
  if (args.length === 1 && args[0] === 'cancelacion-historica-plan') {
    return { fuente: 'PLAN_NO_EJECUTADO', escrituraImplementada: false,
      esperado: 'HTTP 404 y detalle.caminoViejo=true',
      requisitos: ['autorización explícita de escritura', 'PRUEBA verificada de forma inequívoca',
        'histórico de prueba autorizado', 'comparación anterior/posterior por WG'] };
  }
  const command = args[0];
  if (!['yo', 'historico'].includes(command) || args[1] !== '--wg-prueba' ||
      args.length !== (command === 'yo' ? 2 : 3)) throw new Error('Uso inválido');
  const id = args[2];
  if (command === 'historico' && !/^[A-Za-z0-9_-]{1,64}$/.test(id ?? '')) throw new Error('Identificador inválido');
  const base = new URL(env.D0_WG_URL);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
      !['', '/', '/api/servicio', '/api/servicio/'].includes(base.pathname)) throw new Error('Origen HTTPS inválido');
  const token = env.D0_WG_TOKEN;
  if (typeof token !== 'string' || !/^[\x21-\x7e]+$/.test(token) || !env.D0_WG_CA_CERT) throw new Error('Falta token o CA');
  const ca = read(env.D0_WG_CA_CERT);
  // Contrato de identificación provisional, cerrado ante ausencia o diferencias.
  // No permite escrituras y no sustituye la confirmación de ambiente por WG.
  const environment = await request(new URL('/api/estado', base), { ca });
  if (environment.status !== 200 || environment.body?.modo !== 'PRUEBA') {
    throw new Error('El destino no acredita modo PRUEBA; no se envió el token');
  }
  const who = await request(new URL('/api/servicio/yo', base), { ca, token });
  const reports = [{ prueba: 1, ...evidence(who.status, who.body) }];
  if (who.status !== 200) throw new Error('WG no autorizó la consulta de identidad');
  if (command === 'historico') {
    const response = await request(new URL(`/api/servicio/pedidos/tienda/${encodeURIComponent(id)}`, base), { ca, token });
    reports.push({ prueba: 12, ...evidence(response.status, response.body) });
  }
  return { fuente: 'WG_PRUEBA_HTTP', fechaUtc: new Date().toISOString(),
    modoPruebaObservado: true, contratosAprobadosAutomaticamente: false, informes: reports };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await run(process.argv.slice(2), process.env), null, 2)); }
  catch {
    // No imprimir excepciones: pueden contener URL, rutas locales, IDs o secretos.
    console.error('D0 bloqueado: revisar argumentos, configuración privada, CA, modo PRUEBA y contrato. No se guarda respuesta cruda.');
    process.exitCode = 1;
  }
}
