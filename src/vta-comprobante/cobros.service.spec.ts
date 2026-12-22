import { CobrosService } from './cobros.service';

describe('CobrosService tieneCobroFacturaDelPedido', () => {
  const creado = new Date('2026-08-04T12:00:00Z');
  const pedido = {
    external_id: 'pedido-original',
    cliente_cuit: '20123456789',
    cliente_mail: 'cliente@test.com',
    total: 1500,
    creado,
  };
  const comprobanteRepo = {
    findOne: jest.fn(),
  };
  const cobroFacturaRepo = {
    findOne: jest.fn(),
  };
  let service: CobrosService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CobrosService(
      {} as any,
      comprobanteRepo as any,
      {} as any,
      {} as any,
      cobroFacturaRepo as any,
    );
    cobroFacturaRepo.findOne.mockResolvedValue({ cobro: 'COBRO-1' });
  });

  it('acepta un comprobante nuevo vinculado al mismo pedido', async () => {
    comprobanteRepo.findOne.mockResolvedValue({
      cliente: pedido.cliente_cuit,
      total: pedido.total,
      anulado: false,
      observaciones_int: 'PEDIDO_WEB:pedido-original',
    });

    await expect(
      service.tieneCobroFacturaDelPedido('FX', 'X 00001 00000001', pedido),
    ).resolves.toBe(true);
  });

  it('acepta un comprobante vinculado con notas agregadas despues de la referencia', async () => {
    comprobanteRepo.findOne.mockResolvedValue({
      cliente: pedido.cliente_cuit,
      total: pedido.total,
      anulado: false,
      observaciones_int:
        'PEDIDO_WEB:pedido-original | Nota contable agregada por el ERP',
    });

    await expect(
      service.tieneCobroFacturaDelPedido('FX', 'X 00001 00000001', pedido),
    ).resolves.toBe(true);
  });

  it('acepta notas agregadas con un espacio aunque no tengan separador', async () => {
    comprobanteRepo.findOne.mockResolvedValue({
      cliente: pedido.cliente_cuit,
      total: pedido.total,
      anulado: false,
      observaciones_int:
        'PEDIDO_WEB:pedido-original PAGO: Cliente CUIL: 20-12345678-9',
    });

    await expect(
      service.tieneCobroFacturaDelPedido('FX', 'X 00001 00000001', pedido),
    ).resolves.toBe(true);
  });

  it('rechaza un numero reutilizado vinculado a otro pedido', async () => {
    comprobanteRepo.findOne.mockResolvedValue({
      cliente: pedido.cliente_cuit,
      total: pedido.total,
      anulado: false,
      observaciones_int: 'PEDIDO_WEB:otro-pedido',
    });

    await expect(
      service.tieneCobroFacturaDelPedido('FX', 'X 00001 00000001', pedido),
    ).resolves.toBe(false);
    expect(cobroFacturaRepo.findOne).not.toHaveBeenCalled();
  });

  it('rechaza una referencia de otro pedido aunque tenga notas agregadas', async () => {
    comprobanteRepo.findOne.mockResolvedValue({
      cliente: pedido.cliente_cuit,
      total: pedido.total,
      anulado: false,
      observaciones_int:
        'PEDIDO_WEB:otro-pedido | Nota contable agregada por el ERP',
    });

    await expect(
      service.tieneCobroFacturaDelPedido('FX', 'X 00001 00000001', pedido),
    ).resolves.toBe(false);
    expect(cobroFacturaRepo.findOne).not.toHaveBeenCalled();
  });

  it('rechaza otro pedido aunque las notas no tengan separador', async () => {
    comprobanteRepo.findOne.mockResolvedValue({
      cliente: pedido.cliente_cuit,
      total: pedido.total,
      anulado: false,
      observaciones_int: 'PEDIDO_WEB:otro-pedido PAGO: Cliente',
    });

    await expect(
      service.tieneCobroFacturaDelPedido('FX', 'X 00001 00000001', pedido),
    ).resolves.toBe(false);
    expect(cobroFacturaRepo.findOne).not.toHaveBeenCalled();
  });

  it('acepta un comprobante anterior que coincide con los datos del pedido', async () => {
    comprobanteRepo.findOne.mockResolvedValue({
      cliente: pedido.cliente_cuit,
      email: pedido.cliente_mail,
      total: pedido.total,
      fecha: new Date(creado.getTime() + 5_000),
      anulado: false,
      observaciones_int: null,
    });

    await expect(
      service.tieneCobroFacturaDelPedido('FX', 'X 00001 00000001', pedido),
    ).resolves.toBe(true);
  });

  it('rechaza un comprobante anterior reutilizado mucho despues', async () => {
    comprobanteRepo.findOne.mockResolvedValue({
      cliente: pedido.cliente_cuit,
      email: pedido.cliente_mail,
      total: pedido.total,
      fecha: new Date(creado.getTime() + 24 * 60 * 60_000),
      anulado: false,
      observaciones_int: null,
    });

    await expect(
      service.tieneCobroFacturaDelPedido('FX', 'X 00001 00000001', pedido),
    ).resolves.toBe(false);
    expect(cobroFacturaRepo.findOne).not.toHaveBeenCalled();
  });
});

describe('CobrosService comprobanteEliminadoDelPedido', () => {
  const pedido = {
    external_id: 'pedido-original',
    cliente_cuit: '20123456789',
    cliente_mail: 'cliente@test.com',
    total: 1500,
    creado: new Date('2026-12-21T12:00:00Z'),
  };
  const propio = {
    cliente: pedido.cliente_cuit,
    total: pedido.total,
    anulado: false,
    observaciones_int: 'PEDIDO_WEB:pedido-original',
  };
  const comprobanteRepo = { findOne: jest.fn(), find: jest.fn() };
  let service: CobrosService;

  beforeEach(() => {
    jest.clearAllMocks();
    comprobanteRepo.find.mockResolvedValue([]);
    service = new CobrosService(
      {} as any,
      comprobanteRepo as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  const eliminado = () =>
    service.comprobanteEliminadoDelPedido('FX', 'X 00001 00026010', pedido);

  it('no lo considera eliminado si el comprobante sigue siendo del pedido', async () => {
    comprobanteRepo.findOne.mockResolvedValue(propio);

    await expect(eliminado()).resolves.toBe(false);
    expect(comprobanteRepo.find).not.toHaveBeenCalled();
  });

  it('no lo considera eliminado si el comprobante propio fue editado', async () => {
    comprobanteRepo.findOne.mockResolvedValue({ ...propio, total: 999 });

    await expect(eliminado()).resolves.toBe(false);
    expect(comprobanteRepo.find).not.toHaveBeenCalled();
  });

  it('lo considera eliminado si el numero ya no existe', async () => {
    comprobanteRepo.findOne.mockResolvedValue(null);

    await expect(eliminado()).resolves.toBe(true);
  });

  it.each([
    ['otro pedido', 'PEDIDO_WEB:otro-pedido | nota'],
    ['un comprobante manual', null],
  ])(
    'lo considera eliminado si el numero lo reutilizo %s',
    async (_, observaciones_int) => {
      comprobanteRepo.findOne.mockResolvedValue({
        cliente: '20999999999',
        total: 10,
        anulado: false,
        fecha: new Date('2026-12-21T18:00:00Z'),
        observaciones_int,
      });

      await expect(eliminado()).resolves.toBe(true);
    },
  );

  it('no lo considera eliminado si la referencia del pedido esta en otro numero', async () => {
    comprobanteRepo.findOne.mockResolvedValue(null);
    comprobanteRepo.find.mockResolvedValue([
      { observaciones_int: 'PEDIDO_WEB:pedido-original | renumerado' },
    ]);

    await expect(eliminado()).resolves.toBe(false);
  });

  it('ignora referencias de pedidos cuyo id solo empieza igual', async () => {
    comprobanteRepo.findOne.mockResolvedValue(null);
    comprobanteRepo.find.mockResolvedValue([
      { observaciones_int: 'PEDIDO_WEB:pedido-original-2' },
    ]);

    await expect(eliminado()).resolves.toBe(true);
  });
});

describe('CobrosService cobrarFactura', () => {
  it('valida las cuentas contra la tabla tsr_cuenta de la nueva estructura', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const dataSource = {
      transaction: jest.fn(async (callback) => callback({ query })),
    };
    const service = new CobrosService(
      dataSource as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      service.cobrarFactura('FX', 'X 00001 00000001', {
        modalidad: 'CUENTA',
        medioId: 'BANCOGALICIA',
      }),
    ).rejects.toThrow('no existe en tsr_cuenta');

    expect(query).toHaveBeenCalledWith(
      'SELECT 1 FROM tsr_cuenta WHERE id = ? LIMIT 1',
      ['BANCOGALICIA'],
    );
  });
});
