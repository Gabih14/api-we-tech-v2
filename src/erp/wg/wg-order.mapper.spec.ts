import type { PedidoParaERP } from '../contracts/pedido-erp';
import { mapearAltaPedidoWg } from './wg-order.mapper';

function pedido(cambios: Partial<PedidoParaERP> = {}): PedidoParaERP {
  return {
    externalId: 'test-001',
    fecha: new Date('2026-11-27T03:00:05Z'),
    factura: null,
    ivaPorcentaje: 0,
    totalCentavos: 4900,
    cliente: { documento: { tipo: 'CUIT', numero: '20-12345678-6' } },
    productos: [{ sku: 'SKU', cantidad: 2, subtotalCentavos: 4900 }],
    envio: { modo: 'pickup' },
    pago: { medio: 'transfer' },
    ...cambios,
  };
}

describe('Mapeo del alta WG', () => {
  it('arma una transferencia pendiente para retiro sin completar la ficha del cliente', () => {
    const resultado = mapearAltaPedidoWg(
      pedido({
        cliente: {
          ...pedido().cliente,
          email: 'a***@test.example',
          telefono: '***12',
        },
      }),
    );
    expect(JSON.parse(JSON.stringify(resultado))).toEqual({
      origen: 'tienda',
      externalId: 'test-001',
      fecha: '2026-11-27 00:00:05',
      factura: 'X',
      cliente: { cuit: '20123456786' },
      items: [{ item: 'SKU', cantidad: 2, precio: '24.50', ajuste: 0 }],
      descuento: { porcentaje: 0, cupon: null },
      envio: { modo: 'retira', direccion: '', transporte: null, costo: '0.00' },
      pago: { medio: 'TRANSFERENCIA', estado: 'pendiente', importe: '49.00' },
      reservar: true,
      notas: '',
      vendedor: 'WEB',
    });
  });

  it.each([
    ['A', 'RI'],
    ['B', 'CF'],
  ] as const)(
    'conserva el IVA al centavo para factura %s, con cupón y envío adicional',
    (factura, condicionIva) => {
      const resultado = mapearAltaPedidoWg(
        pedido({
          factura,
          ivaPorcentaje: 21,
          totalCentavos: 12105,
          productos: [
            { sku: 'SKU1', cantidad: 3, subtotalCentavos: 2 },
            {
              sku: 'SKU2',
              cantidad: 1,
              subtotalCentavos: 2,
              series: ['SERIE-1'],
            },
          ],
          cliente: {
            ...pedido().cliente,
            apellido: 'Pérez',
            nombres: 'Ana',
            condicionIva,
          },
          cupon: 'TIENDA',
          envio: {
            modo: 'shipping',
            direccion: 'Calle 123',
            costoAdicionalCentavos: 10000,
          },
          pago: { medio: 'online', tarjeta: 'debit' },
        }),
      );
      expect(resultado.cliente).toMatchObject({
        razonSocial: 'Pérez, Ana',
        condicionIva,
      });
      expect(resultado.items).toEqual([
        { item: 'SKU1', cantidad: 3, precio: '0.0067', ajuste: 0 },
        {
          item: 'SKU2',
          cantidad: 1,
          precio: '0.03',
          ajuste: 0,
          series: ['SERIE-1'],
        },
      ]);
      expect(resultado.descuento).toEqual({ porcentaje: 0, cupon: 'TIENDA' });
      expect(resultado.envio.costo).toBe('121.00');
      expect(resultado.pago).toEqual({
        medio: 'NAVE',
        tarjeta: 'debito',
        estado: 'pendiente',
        importe: '121.05',
      });
    },
  );

  it('no duplica el envío virtual y conserva una bonificación total', () => {
    const resultado = mapearAltaPedidoWg(
      pedido({
        productos: [
          ...pedido().productos,
          {
            sku: 'ENV-1',
            cantidad: 1,
            subtotalCentavos: 0,
            precioUnitarioAntesDeBonificacionCentavos: 5500,
          },
        ],
        envio: {
          modo: 'shipping',
          costoAdicionalCentavos: 0,
          direccion: 'Calle 123',
        },
      }),
    );
    expect(resultado.envio.costo).toBe('0.00');
    expect(resultado.items[1]).toEqual({
      item: 'ENV-1',
      cantidad: 1,
      precio: '55.00',
      ajuste: -100,
    });
    expect(resultado.pago.importe).toBe('49.00');
  });

  it('divide líneas sólo cuando el precio unitario de cuatro decimales no alcanza', () => {
    const resultado = mapearAltaPedidoWg(
      pedido({
        totalCentavos: 100000,
        productos: [{ sku: 'SKU', cantidad: 700, subtotalCentavos: 100000 }],
      }),
    );
    expect(resultado.items).toEqual([
      { item: 'SKU', cantidad: 699, precio: '1.42', ajuste: 0 },
      { item: 'SKU', cantidad: 1, precio: '7.42', ajuste: 0 },
    ]);
  });

  it('rechaza importes incompatibles con el total del checkout', () => {
    expect(() => mapearAltaPedidoWg(pedido({ totalCentavos: 4500 }))).toThrow(
      'difiere',
    );
  });

  it('permite cantidades fraccionarias sólo en servicios', () => {
    const linea = { sku: 'SERV', cantidad: 2.5, subtotalCentavos: 4900 };
    expect(() => mapearAltaPedidoWg(pedido({ productos: [linea] }))).toThrow(
      'cantidad',
    );
    expect(
      mapearAltaPedidoWg(pedido({ productos: [{ ...linea, servicio: true }] }))
        .items,
    ).toEqual([{ item: 'SERV', cantidad: 2.5, precio: '19.60', ajuste: 0 }]);
  });
});
