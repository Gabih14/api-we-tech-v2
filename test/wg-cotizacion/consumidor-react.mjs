/**
 * Recorre captura -> Nest -> HTTP -> codigo real de React. Cotiza cada SKU con
 * precio MINORISTA en X y A, y valida la respuesta con el contrato del frontend.
 * Requiere servidor-offline.ts en marcha. Solo acepta un backend local.
 *
 *   node test/wg-cotizacion/consumidor-react.mjs RUTA_WEB_WETECH [URL]
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const raiz = path.resolve(process.argv[2] ?? '../Web-WeTECH');
const api = process.argv[3] ?? 'http://127.0.0.1:3399';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(api))
  throw new Error('Solo se admite el backend offline local');

// El navegador agrega Origin y cookies; en Node hay que hacerlo a mano.
const fetchReal = globalThis.fetch;
let cookie = '';
globalThis.fetch = async (url, opciones = {}) => {
  if (!String(url).startsWith(`${api}/`)) throw new Error('Salida externa');
  const headers = new Headers(opciones.headers);
  headers.set('Origin', 'http://localhost:5173');
  if (cookie) headers.set('Cookie', cookie);
  const respuesta = await fetchReal(url, { ...opciones, headers });
  const nueva = respuesta.headers.get('set-cookie');
  if (nueva) cookie = nueva.split(';')[0];
  return respuesta;
};

const requerir = createRequire(path.join(raiz, 'package.json'));
const viteDir = path.dirname(requerir.resolve('vite/package.json'));
const { createServer } = await import(
  pathToFileURL(path.join(viteDir, 'dist/node/index.js')).href
);
const vite = await createServer({
  root: raiz,
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, watch: null, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  define: { 'import.meta.env.VITE_API_URL': JSON.stringify(api) },
});
const informe = { cotizables: 0, cotizados: {}, bloqueos: {}, pesos: {}, envioGratis: 0, monedas: {} };
const sumar = (mapa, clave) => (mapa[clave] = (mapa[clave] ?? 0) + 1);
try {
  const { requestWgQuote } = await vite.ssrLoadModule('/src/services/wgQuote.ts');
  const { acceptWgQuote } = await vite.ssrLoadModule('/src/utils/wgQuote.ts');
  const catalogo = await (await fetch(`${api}/stk-item/catalogo`)).json();
  if (catalogo.fuente !== 'WG' || catalogo.compraHabilitada !== false)
    throw new Error('Catalogo WG no conforme');
  const variantes = catalogo.productos
    .flatMap((producto) => producto.variantes)
    // V3 rechaza ENV como producto: el envio va solo en envio.costo.
    .filter(
      ({ id, comercialWg }) =>
        comercialWg.precios.MINORISTA && !/^\s*ENV(?:-|$)/i.test(id),
    );
  informe.cotizables = variantes.length;
  const destino = {
    modo: 'shipping',
    revision: 1,
    pin: { latitud: '-32.89', longitud: '-68.84' },
    direccion: {
      calle: 'Calle de prueba', numero: '1', sinNumero: false,
      localidad: 'Mendoza', departamento: 'Capital', provincia: 'Mendoza',
      pais: 'AR', codigoPostal: '5500',
    },
  };
  for (const variante of variantes) {
    sumar(informe.monedas, variante.comercialWg.precios.MINORISTA.moneda);
    for (const [caso, extra] of [
      ['X_retiro', { factura: 'X', entrega: { modo: 'pickup' } }],
      ['A_envio', { factura: 'A', entrega: destino }],
    ]) {
      const solicitud = {
        version: 1, medio: 'online',
        productos: [{ sku: variante.id, cantidad: 1 }],
        documento: { tipo: 'CUIT', numero: '20123456789' },
        ...extra,
      };
      try {
        const cotizacion = await requestWgQuote(solicitud);
        acceptWgQuote(cotizacion, solicitud);
        if (cotizacion.contratoWg.items[0].item !== variante.id)
          throw new Error('El SKU enviado a WG no es el exacto');
        sumar(informe.cotizados, caso);
        if (extra.entrega.modo === 'shipping') {
          sumar(informe.pesos, cotizacion.lineas[0].pesoEstado);
          if (cotizacion.envio.gratuitoPorPeso) informe.envioGratis++;
        }
      } catch (error) {
        if (!error.result?.code) throw error; // Ruptura de contrato, no bloqueo.
        sumar(informe.bloqueos, `${caso}:${error.result.code}`);
      }
    }
  }
} finally {
  await vite.close();
}
console.log(JSON.stringify(informe, null, 2));
