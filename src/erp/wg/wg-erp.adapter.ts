import { Injectable } from '@nestjs/common';
import { AdaptadorERP } from '../adaptador-erp';
import type { ItemCheckoutERP } from '../contracts/checkout-erp';
import {
  ESTADOS_PEDIDO_ERP,
  type OperacionesPedidoERP,
  type PedidoParaERP,
  type ResultadoPedidoERP,
} from '../contracts/pedido-erp';
import { objetoWg, WgApiError } from './wg-api-error';
import { WgApiClient } from './wg-api.client';
import { mapearAltaPedidoWg } from './wg-order.mapper';
import type { AltaPedidoWg } from './wg-contracts';
import type { CobroWg } from './wg-payment';

@Injectable()
export class WgErpAdapter extends AdaptadorERP implements OperacionesPedidoERP {
  constructor(private readonly client: WgApiClient) {
    super();
  }

  async crearPedido(pedido: PedidoParaERP): Promise<ResultadoPedidoERP> {
    return this.enviarAlta(mapearAltaPedidoWg(pedido));
  }

  async enviarAlta(cuerpo: AltaPedidoWg): Promise<ResultadoPedidoERP> {
    await this.exigirPedidoNoHistorico(cuerpo.externalId, true);
    const respuesta = await this.client.crearPedido(cuerpo);
    return this.mapearPedido(respuesta, cuerpo.externalId, true);
  }

  async registrarCobro(
    externalId: string,
    cuerpo: CobroWg,
  ): Promise<ResultadoPedidoERP> {
    await this.exigirPedidoNoHistorico(externalId, false);
    const respuesta = await this.client.registrarCobro(externalId, cuerpo);
    return this.mapearPedido(respuesta, externalId, true);
  }

  async consultarPedido(externalId: string): Promise<ResultadoPedidoERP> {
    const respuesta = await this.client.consultarPedido(externalId);
    return this.mapearPedido(respuesta, externalId, false);
  }

  private async exigirPedidoNoHistorico(
    externalId: string,
    altaNueva: boolean,
  ) {
    try {
      const pedido = await this.consultarPedido(externalId);
      if (pedido.caminoViejo)
        throw new WgApiError('definitivo', 'pedido histórico de solo consulta');
    } catch (error) {
      // Sólo un ALTA explícita, ya validada localmente, admite ausencia remota.
      // La consulta de un histórico nunca llama a esta entrada de escritura.
      if (
        altaNueva &&
        error instanceof WgApiError &&
        error.status === 404 &&
        error.motivo === 'recurso inexistente'
      )
        return;
      throw error;
    }
  }

  async leerItemCheckout(id: string): Promise<ItemCheckoutERP | null> {
    let respuesta: unknown;
    try {
      respuesta = await this.client.leerItem(id);
    } catch (error) {
      if (
        error instanceof WgApiError &&
        error.status === 404 &&
        error.motivo === 'recurso inexistente'
      ) {
        return null;
      }
      throw error;
    }
    const item = objetoWg(respuesta);
    if (!item || item.id !== id) {
      throw new WgApiError('recuperable', 'respuesta de ítem inválida', 200);
    }
    const precios = objetoWg(item.precios);
    return {
      id,
      idPadre: typeof item.padre === 'string' ? item.padre : null,
      grupo: typeof item.grupo === 'string' ? item.grupo : null,
      descripcion:
        typeof item.descripcion === 'string' ? item.descripcion : null,
      precios: Object.entries(precios ?? {}).map(([lista, valor]) => {
        const precio = objetoWg(valor);
        const importe = precio?.precio;
        const moneda = precio?.moneda;
        if (!precio || (moneda != null && typeof moneda !== 'string')) {
          throw new WgApiError(
            'recuperable',
            'respuesta de precio inválida',
            200,
          );
        }
        return {
          lista,
          precioVta:
            typeof importe === 'string' || typeof importe === 'number'
              ? String(importe)
              : null,
          // El contrato no especifica el esquema de respuesta de /dolar.
          moneda:
            typeof moneda === 'string'
              ? { id: moneda, cotizacion: null }
              : null,
        };
      }),
    };
  }

  private mapearPedido(
    respuesta: unknown,
    externalId: string,
    escritura: boolean,
  ): ResultadoPedidoERP {
    const body = objetoWg(respuesta);
    const referencia = objetoWg(body?.pedido);
    const estado = ESTADOS_PEDIDO_ERP.find((valor) => valor === body?.estado);
    if (
      !body ||
      !estado ||
      !referencia ||
      referencia.externalId !== externalId ||
      referencia.origen !== 'tienda' ||
      (body.caminoViejo !== undefined &&
        typeof body.caminoViejo !== 'boolean') ||
      (body.caminoViejo !== true &&
        (typeof referencia.id !== 'number' ||
          !Number.isSafeInteger(referencia.id) ||
          referencia.id < 1))
    ) {
      throw new WgApiError(
        escritura ? 'ambiguo' : 'recuperable',
        'respuesta de pedido inválida o sin correspondencia',
        200,
      );
    }
    return {
      ...(typeof referencia.id === 'number' ? { id: referencia.id } : {}),
      ...(typeof body.caminoViejo === 'boolean'
        ? { caminoViejo: body.caminoViejo }
        : {}),
      externalId,
      estado,
      presupuesto: body.presupuesto,
      factura: body.factura,
      cobro: body.cobro,
      saldo: body.saldo,
      aviso: typeof body.aviso === 'string' ? body.aviso : undefined,
      reservaVence:
        typeof body.reservaVence === 'string' ? body.reservaVence : undefined,
      reservaMinutos:
        typeof body.reservaMinutos === 'number'
          ? body.reservaMinutos
          : undefined,
      pagoAVerificar:
        typeof body.pagoAVerificar === 'boolean'
          ? body.pagoAVerificar
          : undefined,
      reservaVencida:
        typeof body.reservaVencida === 'boolean'
          ? body.reservaVencida
          : undefined,
      notaCredito: body.notaCredito,
      caePendiente:
        typeof body.caePendiente === 'boolean' ? body.caePendiente : undefined,
      reemplazaA: body.reemplazaA,
      plataARevisar: body.plataARevisar,
    };
  }
}
