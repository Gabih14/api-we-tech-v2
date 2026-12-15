import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { CheckoutWgV3Service } from '../../checkout-wg-v3/checkout-wg-v3.service';
import type { WgApiClient } from '../../wg/wg-api.client';
import { WgCatalogoService } from '../../wg/wg-catalogo.service';
import { mapearPedidoD2Wg } from '../../wg/wg-d2.mapper';
import { CheckoutWgIntentoService } from '../checkout-wg-intento.service';
import { CheckoutWgReservaService } from '../checkout-wg-reserva.service';
import {
  congelarPresupuestoWg,
  huellaComercialAltaWg,
  normalizarSolicitudPresupuestoWg,
  type ResumenAltaWg,
  verificarAltaWg,
} from '../checkout-wg.presupuesto';
import type { SolicitudIntentoPresupuestoWg } from '../checkout-wg.types';
import { ReservaWgPruebaHttp } from '../reserva-wg-prueba.adapter';
import { fuenteEnMemoria } from './fuente-memoria';

/**
 * Una unica reserva controlada en WG PRUEBA. `preparar` solo hace GET; `ejecutar`
 * exige la huella del resumen aprobado y envia como maximo un ALTA.
 * Alcance acotado: retiro en el local, sin cupon, precios en PES, hasta 3 SKU
 * y 5 unidades. Asi no intervienen Google, tarifas, bas_moneda ni atributos NG.
 */
export type ClienteReservaUnica = Pick<
  WgApiClient,
  'identidad' | 'leerItems' | 'crearPedido' | 'consultarPedido'
>;
export type PedidoReservaUnica = Omit<
  SolicitudIntentoPresupuestoWg,
  'version' | 'cotizacionId'
>;
export interface AutorizacionReservaUnica {
  huella: string;
  externalId: string;
}

const OWNER = 'reserva-unica-wg-prueba';
const fuera = (motivo: string) => () =>
  Promise.reject(new Error(`Fuera del alcance de la reserva unica: ${motivo}`));

export function validarPedidoReservaUnica(pedido: PedidoReservaUnica) {
  const { solicitud } = pedido;
  assert.equal(solicitud?.entrega?.modo, 'pickup', 'Solo retiro en el local');
  assert(!solicitud.codigoCupon, 'Sin cupon');
  assert(
    Array.isArray(solicitud.productos) &&
      solicitud.productos.length >= 1 &&
      solicitud.productos.length <= 3 &&
      solicitud.productos.reduce((s, p) => s + p.cantidad, 0) <= 5,
    'Hasta 3 SKU y 5 unidades',
  );
}

function servicios(client: ClienteReservaUnica, huella: string | null) {
  const config = new ConfigService({
    APP_ENV: 'test',
    WG_LECTURAS_ACTIVAS: 'true',
    WG_API_ACTIVA: 'false',
    WG_DESPACHO_ACTIVO: 'false',
    ERP_SOLO_LECTURA: 'true',
    WG_CATALOGO_MONEDA: 'PES',
  });
  const catalogo = new WgCatalogoService(
    config,
    {} as never, // Lecturas NG prohibidas.
    client as unknown as WgApiClient,
  );
  const cotizaciones = new CheckoutWgV3Service(
    catalogo,
    { findOne: fuera('precio en DOL') } as never,
    { getVerifiedDistanceToDestination: fuera('envio') } as never,
    { cotizarEnvio: fuera('envio') } as never,
    {
      validarUsoCupon: fuera('cupon'),
      resolverPorcentajePorModalidad: fuera('cupon'),
    } as never,
    { leerIdentidades: fuera('descuento por cantidad de filamento') } as never,
  );
  const wg = new ReservaWgPruebaHttp(client, huella);
  const db = fuenteEnMemoria();
  return {
    cotizaciones,
    wg,
    reservas: new CheckoutWgReservaService(
      cotizaciones,
      new CheckoutWgIntentoService(db.back),
      wg,
    ),
  };
}

async function exigirPrueba(client: ClienteReservaUnica) {
  const yo = (await client.identidad()) as Record<string, unknown> | null;
  assert(
    yo?.nombre === 'tienda-prueba' &&
      yo.origen === 'tienda' &&
      Array.isArray(yo.permisos) &&
      yo.permisos.includes('pedidos'),
    'La identidad WG no es tienda-prueba con permiso de pedidos',
  );
}

/** Solo GET: /yo y catalogo MINORISTA. Devuelve lo que se presenta para autorizar. */
export async function prepararReservaUnica(
  client: ClienteReservaUnica,
  pedido: PedidoReservaUnica,
): Promise<{ huella: string; resumen: ResumenAltaWg }> {
  validarPedidoReservaUnica(pedido);
  await exigirPrueba(client);
  const { cotizaciones } = servicios(client, null);
  const presupuesto = await cotizaciones.quote(pedido.solicitud, OWNER);
  const solicitud = normalizarSolicitudPresupuestoWg({
    version: 2,
    cotizacionId: presupuesto.cotizacionId,
    ...pedido,
  });
  const { alta } = congelarPresupuestoWg(
    solicitud,
    presupuesto,
    'test-' + presupuesto.cotizacionId.replaceAll('-', ''),
    Date.now(),
  );
  return {
    huella: huellaComercialAltaWg(alta),
    resumen: verificarAltaWg(alta, presupuesto),
  };
}

/**
 * Recotiza y reserva. `antesDeEnviar` recibe el externalId antes del POST para
 * guardarlo: si el proceso cae, se recupera con `consultarReservaUnica`.
 */
export async function ejecutarReservaUnica(
  client: ClienteReservaUnica,
  pedido: PedidoReservaUnica,
  autorizacion: AutorizacionReservaUnica,
  antesDeEnviar: (externalId: string) => void,
) {
  validarPedidoReservaUnica(pedido);
  assert(/^[a-f0-9]{64}$/.test(autorizacion.huella), 'Huella invalida');
  assert(
    /^test-[a-f0-9]{32}$/.test(autorizacion.externalId),
    'externalId autorizado invalido',
  );
  await exigirPrueba(client);
  const { cotizaciones, reservas } = servicios(client, autorizacion.huella);
  const presupuesto = await cotizaciones.quote(pedido.solicitud, OWNER);
  antesDeEnviar(autorizacion.externalId);
  return reservas.confirmarPreparado(
    OWNER,
    'reserva-unica-' + randomUUID(),
    {
      version: 2,
      cotizacionId: presupuesto.cotizacionId,
      ...pedido,
    },
    autorizacion.externalId,
  );
}

/** Solo GET por externalId. Nunca reenvia el ALTA. */
export async function consultarReservaUnica(
  client: ClienteReservaUnica,
  externalId: string,
) {
  await exigirPrueba(client);
  const cuerpo = await client.consultarPedido(externalId);
  const mapeo = mapearPedidoD2Wg(cuerpo, { externalId, erpCaminoLocal: 'WG' });
  return {
    cuerpo,
    tipo: mapeo.tipo,
    incidencias: mapeo.incidencias,
    estado: mapeo.tipo === 'INVALIDO' ? null : mapeo.dato.estado,
    reservaVence: mapeo.tipo === 'INVALIDO' ? null : mapeo.dato.reserva.vence,
  };
}
