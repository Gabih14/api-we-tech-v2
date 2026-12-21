import { CheckoutWgPagoService } from './checkout-wg-pago.service';
import { PagoWgDeshabilitado, type PagoWgPort } from './pago-wg.port';

const OWNER = 'cliente-wg';
const ID = '11111111-1111-4111-8111-111111111111';
const EXTERNAL = 'test-' + 'a'.repeat(32);
const OPERACION = '22222222-2222-4222-8222-222222222222';
const preparacion = {
  tipo: 'PREPARADO' as const,
  referencia: 'nave-intencion-1',
  transaccionId: 'nave-transaccion-1',
  checkoutUrl: 'https://checkout.sandbox.invalid/pago/1',
  importeCentavos: '2799900',
  moneda: 'ARS' as const,
};

const intento = (
  medio: 'online' | 'transfer' = 'online',
  estado = 'RESERVADO',
) =>
  ({
    id: ID,
    pedidoId: 1,
    externalId: EXTERNAL,
    estado,
    solicitud: { productos: [{ sku: 'SKU-1', cantidad: 1 }], medio },
    cotizacion: {
      alcance: 'PRESUPUESTO_V3',
      totalCentavos: '2799900',
      alta: {
        items: [{ item: 'SKU-1', cantidad: 1, precio: '27999.00', ajuste: 0 }],
        envio: { costo: '0.00' },
        cliente: {
          dni: '12345678',
          razonSocial: 'Cliente Prueba',
          email: 'cliente@example.invalid',
        },
      },
    },
    reservaVenceEnMs: '1797364804000',
    referenciaPago: null,
  }) as any;

function setup(port?: Partial<PagoWgPort>) {
  const intentos = {
    consultar: jest.fn().mockResolvedValue(intento()),
    iniciarPreparacionPago: jest.fn(),
    iniciarConciliacionPago: jest.fn(),
    registrarPreparacionPago: jest.fn(async (_id, _owner, _token, resultado) =>
      intento(
        'online',
        resultado.tipo === 'PREPARADO' ? 'PAGO_PREPARADO' : 'PAGO_INCIERTO',
      ),
    ),
  };
  const proveedor = {
    habilitado: true,
    preparar: jest.fn().mockResolvedValue(preparacion),
    consultar: jest.fn().mockResolvedValue(preparacion),
    ...port,
  };
  return {
    service: new CheckoutWgPagoService(intentos as any, proveedor as any),
    intentos,
    proveedor,
  };
}

const adquirido = (medio: 'online' | 'transfer' = 'online') => ({
  adquirido: true,
  token: 'lease-1',
  operacion: OPERACION,
  intento: intento(medio),
});

describe('CheckoutWgPagoService aislado', () => {
  it('no reclama ni prepara pago si falta el pedido WG local', async () => {
    const e = setup();
    e.intentos.consultar.mockResolvedValueOnce({ ...intento(), pedidoId: null });
    await expect(e.service.preparar(OWNER, ID)).rejects.toMatchObject({ status: 409 });
    expect(e.intentos.iniciarPreparacionPago).not.toHaveBeenCalled();
    expect(e.proveedor.preparar).not.toHaveBeenCalled();
  });
  it('responde 423 por defecto y no reclama una operacion', async () => {
    const intentos = { iniciarPreparacionPago: jest.fn() };
    const service = new CheckoutWgPagoService(
      intentos as any,
      new PagoWgDeshabilitado(),
    );
    await expect(service.preparar(OWNER, ID)).rejects.toMatchObject({
      status: 423,
      response: { code: 'PAGO_WG_NO_HABILITADO' },
    });
    expect(intentos.iniciarPreparacionPago).not.toHaveBeenCalled();
  });

  it('prepara una vez con externalId, operacion e importe persistidos', async () => {
    const e = setup();
    e.intentos.iniciarPreparacionPago
      .mockResolvedValueOnce(adquirido())
      .mockResolvedValueOnce({
        adquirido: false,
        intento: intento('online', 'PAGO_PREPARADO'),
      });
    await e.service.preparar(OWNER, ID);
    await e.service.preparar(OWNER, ID);
    expect(e.proveedor.preparar).toHaveBeenCalledTimes(1);
    expect(e.proveedor.preparar).toHaveBeenCalledWith({
      externalId: EXTERNAL,
      operacion: OPERACION,
      medio: 'NAVE',
      moneda: 'ARS',
      totalCentavos: '2799900',
      reservaVenceEnMs: '1797364804000',
      nave: {
        productos: [
          {
            id: 'SKU-1',
            nombre: 'SKU-1',
            descripcion: 'SKU-1',
            cantidad: 1,
            precioUnitarioCentavos: '2799900',
          },
        ],
        comprador: expect.objectContaining({
          usuarioId: 'cliente@example.invalid',
          tipoDocumento: 'DNI',
          numeroDocumento: '12345678',
        }),
      },
    });
    expect(e.intentos.registrarPreparacionPago).toHaveBeenCalledTimes(1);
  });

  it('transferencia usa la misma coordinacion sin crear un cobro', async () => {
    const e = setup();
    e.intentos.iniciarPreparacionPago.mockResolvedValue(adquirido('transfer'));
    await e.service.preparar(OWNER, ID);
    expect(e.proveedor.preparar).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: EXTERNAL,
        operacion: OPERACION,
        medio: 'TRANSFERENCIA',
      }),
    );
  });

  it('un timeout queda incierto y concilia la misma operacion sin preparar otra', async () => {
    const e = setup({
      preparar: jest.fn().mockRejectedValue(Error('timeout')),
    });
    e.intentos.iniciarPreparacionPago.mockResolvedValue(adquirido());
    e.intentos.iniciarConciliacionPago.mockResolvedValue({
      ...adquirido(),
      token: 'lease-consulta',
    });
    await e.service.preparar(OWNER, ID);
    await e.service.conciliar(OWNER, ID);
    expect(e.proveedor.preparar).toHaveBeenCalledTimes(1);
    expect(e.proveedor.consultar).toHaveBeenCalledTimes(1);
    expect(e.proveedor.consultar).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: EXTERNAL, operacion: OPERACION }),
    );
    expect(e.intentos.registrarPreparacionPago).toHaveBeenNthCalledWith(
      1,
      ID,
      OWNER,
      'lease-1',
      { tipo: 'INCIERTO' },
    );
  });

  it.each(['COTIZADO', 'RESERVA_INCIERTA', 'VENCIDO', 'REVISION'])(
    '%s no adquiere preparacion ni llama al proveedor',
    async (estado) => {
      const e = setup();
      e.intentos.iniciarPreparacionPago.mockResolvedValue({
        adquirido: false,
        intento: intento('online', estado),
      });
      expect((await e.service.preparar(OWNER, ID)).estado).toBe(estado);
      expect(e.proveedor.preparar).not.toHaveBeenCalled();
    },
  );
});
