import { capturaSintetica } from '../../../../test/wg-cotizacion/captura-sintetica';
import { WgApiError } from '../../wg/wg-api-error';
import type { AltaPedidoWg } from '../../wg/wg-contracts';
import { reservado } from './reserva-wg-simulada';
import {
  consultarReservaUnica,
  ejecutarReservaUnica,
  prepararReservaUnica,
  type PedidoReservaUnica,
} from './reserva-unica';

const pedido = (): PedidoReservaUnica => ({
  solicitud: {
    version: 1,
    productos: [
      { sku: 'TEST-PLA-NEGRO', cantidad: 2 },
      { sku: 'TEST-SIN-PESO', cantidad: 1 },
    ],
    medio: 'transfer',
    factura: 'B',
    documento: { tipo: 'DNI', numero: '30111222' },
    entrega: { modo: 'pickup' },
  },
  cliente: { apellido: 'Prueba', nombres: 'Cliente', condicionIva: 'CF' },
});

function wgFicticio() {
  const items = structuredClone(capturaSintetica.items) as {
    id: string;
    precios: { MINORISTA: { precio: string } };
  }[];
  const llamadas: string[] = [];
  const existentes = new Map<string, unknown>();
  const client = {
    identidad: jest.fn(() => {
      llamadas.push('GET yo');
      return Promise.resolve({
        nombre: 'tienda-prueba',
        origen: 'tienda',
        empresa: 'principal',
        permisos: ['catalogo', 'pedidos'],
      });
    }),
    leerItems: jest.fn((pagina: number, porPagina: number) => {
      llamadas.push('GET items');
      return Promise.resolve({
        total: items.length,
        pagina,
        porPagina,
        items: items.slice((pagina - 1) * porPagina, pagina * porPagina),
      });
    }),
    consultarPedido: jest.fn((externalId: string) => {
      llamadas.push('GET pedido');
      return existentes.has(externalId)
        ? Promise.resolve(existentes.get(externalId))
        : Promise.reject(
            new WgApiError('definitivo', 'recurso inexistente', 404, {}),
          );
    }),
    crearPedido: jest.fn((alta: AltaPedidoWg) => {
      llamadas.push('POST pedidos');
      const cuerpo = reservado(
        alta.externalId,
        new Date(Date.now() + 20 * 60_000).toISOString(),
      ).cuerpo;
      existentes.set(alta.externalId, cuerpo);
      return Promise.resolve(cuerpo);
    }),
  };
  return { client, items, llamadas };
}

describe('reserva unica en WG PRUEBA (WG ficticio)', () => {
  it('preparar solo consulta y resume el pedido verificado', async () => {
    const wg = wgFicticio();
    const plan = await prepararReservaUnica(wg.client, pedido());
    expect(wg.llamadas.every((l) => l.startsWith('GET '))).toBe(true);
    expect(wg.client.consultarPedido).not.toHaveBeenCalled();
    expect(plan.huella).toMatch(/^[a-f0-9]{64}$/);
    // 20000,5550 + 21 % = 24200,67155 -> 24200,6716; x 2 - 15 % = 41141,14.
    expect(plan.resumen).toMatchObject({
      factura: 'B',
      medio: 'TRANSFERENCIA',
      cliente: { dni: '30111222', razonSocial: 'Prueba, Cliente' },
      renglones: [
        {
          sku: 'TEST-PLA-NEGRO',
          cantidad: 2,
          precioSinIva: '20000.5550',
          alicuota: '21.00',
          precioFinal: '24200.6716',
          descuento: '15.00',
          origenDescuento: 'producto',
          subtotal: '41141.14',
        },
        { sku: 'TEST-SIN-PESO', precioFinal: '10890.00', subtotal: '10890.00' },
      ],
      envio: { modo: 'retira', direccion: '', costo: '0.00' },
      total: '52031.14',
    });
  });

  it('ejecutar con la huella del plan envia un ALTA y queda reservado', async () => {
    const wg = wgFicticio();
    const { huella } = await prepararReservaUnica(wg.client, pedido());
    let guardado = '';
    const vista = await ejecutarReservaUnica(
      wg.client,
      pedido(),
      huella,
      (externalId) => {
        expect(wg.client.crearPedido).not.toHaveBeenCalled();
        guardado = externalId;
      },
    );
    expect(vista).toMatchObject({
      estado: 'RESERVADO',
      externalId: guardado,
      totalCentavos: '5203114',
      puedeCobrar: false,
    });
    expect(wg.client.crearPedido).toHaveBeenCalledTimes(1);
    expect(
      (await consultarReservaUnica(wg.client, guardado)).estado,
    ).toMatchObject({ valor: 'reservado' });
    expect(wg.client.crearPedido).toHaveBeenCalledTimes(1);
  });

  it('si el precio cambio desde el plan no envia nada', async () => {
    const wg = wgFicticio();
    const { huella } = await prepararReservaUnica(wg.client, pedido());
    wg.items.find((i) => i.id === 'TEST-SIN-PESO')!.precios.MINORISTA.precio =
      '9100.0000';
    await expect(
      ejecutarReservaUnica(wg.client, pedido(), huella, () => undefined),
    ).rejects.toMatchObject({ response: { code: 'RESERVA_NO_AUTORIZADA' } });
    expect(wg.client.crearPedido).not.toHaveBeenCalled();
  });

  it('fuera de alcance o fuera de PRUEBA no llega al catalogo', async () => {
    const wg = wgFicticio();
    const conEnvio = pedido();
    conEnvio.solicitud.codigoCupon = 'X';
    await expect(prepararReservaUnica(wg.client, conEnvio)).rejects.toThrow(
      'Sin cupon',
    );
    wg.client.identidad.mockResolvedValueOnce({
      nombre: 'tienda',
      origen: 'tienda',
      empresa: 'principal',
      permisos: ['pedidos'],
    });
    await expect(prepararReservaUnica(wg.client, pedido())).rejects.toThrow(
      'tienda-prueba',
    );
    expect(wg.client.leerItems).not.toHaveBeenCalled();
  });
});
