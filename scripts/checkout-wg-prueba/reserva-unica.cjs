// Reserva unica y manual en WG PRUEBA. Ver docs/checkout-wg-v4-reserva-prueba.md.
//   preparar            GET /yo y catalogo; escribe el plan para revisar.
//   ejecutar HUELLA     como maximo un ALTA, solo con la huella del plan.
//   consultar           GET del externalId guardado; nunca reenvia.
// No lee .env ni conecta bases. No imprime el token ni cuerpos de WG; el plan
// incluye los datos del cliente de prueba y queda en la evidencia privada.
'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { ConfigService } = require('@nestjs/config');
const { WgApiClient } = require('../../dist/src/erp/wg/wg-api.client');
const r = require('../../dist/src/erp/checkout-wg/ensayo/reserva-unica');

const WG_PRUEBA = 'https://192.168.10.50:8443';
const PRIVADO = '/run/private';
const EVIDENCIA = '/evidence';
const escribir = (nombre, dato) =>
  fs.writeFileSync(`${EVIDENCIA}/${nombre}`, JSON.stringify(dato, null, 2), {
    mode: 0o600,
    flag: 'wx', // Nunca sobrescribe evidencia.
  });
const leer = (ruta) => JSON.parse(fs.readFileSync(ruta, 'utf8'));

async function main() {
  const [fase, huella] = process.argv.slice(2);
  assert(['preparar', 'ejecutar', 'consultar'].includes(fase), 'Fase invalida');
  const client = new WgApiClient(
    new ConfigService({
      WG_API_URL: WG_PRUEBA,
      WG_API_TOKEN: fs.readFileSync(`${PRIVADO}/wg-token.txt`, 'utf8').trim(),
      WG_CA_CERT: `${PRIVADO}/ca-local.crt`,
      WG_API_TIMEOUT_MS: 15000,
    }),
  );
  const pedido = () => leer(`${PRIVADO}/pedido.json`);

  if (fase === 'preparar') {
    const plan = await r.prepararReservaUnica(client, pedido());
    escribir('plan.json', plan);
    console.log(JSON.stringify(plan, null, 2));
    console.log('PLAN listo. Revisar y autorizar la huella; no se envio nada.');
    return;
  }
  if (fase === 'ejecutar') {
    const plan = leer(`${EVIDENCIA}/plan.json`);
    assert.equal(huella, plan.huella, 'La huella no es la del plan revisado');
    // Un solo intento por directorio de evidencia, aunque falle.
    escribir('ejecucion.lock', { inicio: new Date().toISOString() });
    const vista = await r.ejecutarReservaUnica(
      client,
      pedido(),
      { huella, externalId: plan.resumen.externalId },
      (externalId) => escribir('pendiente.json', { externalId }),
    );
    escribir('resultado.json', vista);
    console.log(JSON.stringify(vista, null, 2));
    return;
  }
  const { externalId } = leer(`${EVIDENCIA}/pendiente.json`);
  const consulta = await r.consultarReservaUnica(client, externalId);
  escribir(`consulta-${Date.now()}.json`, consulta);
  const { cuerpo: _cuerpo, ...resumen } = consulta;
  console.log(JSON.stringify({ externalId, ...resumen }, null, 2));
}

main().catch((error) => {
  // Mensaje y codigo de error controlados; nunca el objeto completo.
  const code = error?.response?.code ?? error?.motivo;
  console.error(
    'FALLO:',
    code ?? String(error?.message ?? 'desconocido').slice(0, 200),
  );
  process.exitCode = 1;
});
