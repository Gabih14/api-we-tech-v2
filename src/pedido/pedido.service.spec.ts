import { NgErpAdapter } from '../erp/ng-erp.adapter';
import { ErpOutboxService } from '../erp/outbox/erp-outbox.service';
import { ErpResolver } from '../erp/erp-resolver.service';
import { BadRequestException, Logger } from '@nestjs/common';
import { PedidoService } from './pedido.service';
import { CreatePedidoDto } from './dto/create-pedido.dto';

jest.mock('uuid', () => ({
  v4: jest.fn(() => 'pedido-test-id'),
}));

describe('PedidoService recalculo de importes', () => {
  const createRepo = {
    create: jest.fn((pedido) => pedido),
    save: jest.fn(async (pedido) => ({ ...pedido, id: pedido.id ?? 1 })),
    findOne: jest.fn(),
    manager: {
      transaction: jest.fn(async (callback) =>
        callback({ getRepository: () => createRepo }),
      ),
    },
  };
  const stkItemRepo = {
    findOne: jest.fn(),
  };
  // Atributos (Marca+Material) por ítem para la elegibilidad de descuento por cantidad.
  const ATRIBUTOS_POR_ITEM: Record<
    string,
    { marca: string; material: string }
  > = {
    '3N-PLA-1KG-AMAR': { marca: '3n3', material: 'PLA' },
    'EG-PLA-1KG-AZOS': { marca: 'Elegoo', material: 'PLA' },
    'FM-PLA-1KG-GRMA': { marca: 'Fremover', material: 'High Speed PLA' },
    'FM-PLA-1KG-AMAR': { marca: 'Fremover', material: 'High Speed PLA' },
    'G3-PLA1-1KG-NEGR': { marca: 'Grilon3', material: 'PLA' },
    'G3-PLA2-1KG-AMFL': { marca: 'Grilon3', material: 'PLA' },
    'HB-PLA-1KG-BLAN': { marca: 'Hellbot', material: 'PLA' },
  };
  const stkAtributoNodoRepo = {
    createQueryBuilder: jest.fn(() => {
      let arboles: string[] = [];
      const qb: any = {
        innerJoin: () => qb,
        select: () => qb,
        addSelect: () => qb,
        where: (_condition: string, params: any) => {
          arboles = params?.arboles ?? [];
          return qb;
        },
        andWhere: () => qb,
        getRawMany: async () =>
          arboles.flatMap((arbol) => {
            const attr = ATRIBUTOS_POR_ITEM[arbol];
            return attr
              ? [
                  { arbol, clase: 'Marca', valor: attr.marca },
                  { arbol, clase: 'Material', valor: attr.material },
                ]
              : [];
          }),
      };
      return qb;
    }),
  };
  const stockService = {
    findOne: jest.fn(),
    reservarStock: jest.fn(async () => 'DEPOSITO'),
    reservarStockLote: jest.fn(async (solicitudes, contexto) =>
      solicitudes.map((solicitud) => ({
        item: solicitud.item,
        cantidad: solicitud.cantidad,
        deposito: solicitud.item.startsWith('ENV')
          ? 'ENV'
          : (solicitud.deposito ?? 'DEPOSITO'),
        reservaId: contexto ? 'reserva-test' : undefined,
      })),
    ),
    liberarStock: jest.fn(async () => undefined),
    liberarStockLote: jest.fn(async () => undefined),
    confirmarStock: jest.fn(async () => 'DEPOSITO'),
    restaurarStockConfirmado: jest.fn(async () => undefined),
    confirmarStockLote: jest.fn(async (solicitudes) =>
      solicitudes.map((solicitud) => ({
        item: solicitud.item,
        cantidad: solicitud.cantidad,
        depositoReserva: solicitud.item.startsWith('ENV')
          ? 'ENV'
          : (solicitud.deposito ?? 'DEPOSITO'),
      })),
    ),
    restaurarStockConfirmadoLote: jest.fn(async () => undefined),
  };
  const vtaComprobanteService = {
    crearDesdePedido: jest.fn(),
    eliminarComprobantePorPedido: jest.fn(async () => ({ eliminado: true })),
  };
  const configService = {
    get: jest.fn((key: string) => {
      if (key === 'SECRETARIA_EMAIL') {
        return 'secretaria@test.com';
      }
      return undefined;
    }),
  };
  const mailerService = {
    enviarMail: jest.fn(),
    enviarCorreo: jest.fn(async () => undefined),
  };
  const whatsappService = {
    formatearMensajeTransferenciaPendiente: jest.fn(() => 'msg'),
    formatearMensajePedido: jest.fn(() => 'msg'),
    formatearMensajeParaDelivery: jest.fn(() => 'msg'),
  };
  const telegramService = {
    enviarMensaje: jest.fn(async () => undefined),
    enviarMensajeDelivery: jest.fn(async () => undefined),
    enviarMensajeDeliveryGeneral: jest.fn(async () => undefined),
  };
  const cobrosService = {
    cobrarFactura: jest.fn(async () => undefined),
    tieneCobroFacturaDelPedido: jest.fn(async () => true),
  };
  const cuponService = {
    validarUsoCupon: jest.fn(async () => undefined),
    resolverPorcentajePorModalidad: jest.fn(),
  };
  const vtaClienteService = {
    saveDireccionLink: jest.fn(async () => undefined),
    resolverContactoCheckout: jest.fn(),
    actualizarContactoCheckout: jest.fn(async () => undefined),
    ocultarContactoCheckout: jest.fn(() => ({ email: 'n***@e***.***', telefono: '****1234' })),
  };
  const deliveryConfigService = {
    cotizarEnvio: jest.fn(),
    findOne: jest.fn(),
  };

  let service: PedidoService;
  const wgOutbox = { registrarPago: jest.fn(), registrarPagoEnRevision: jest.fn() };
  let warnSpy: jest.SpyInstance;

  const dtoBase = (
    overrides: Partial<CreatePedidoDto> = {},
  ): CreatePedidoDto => ({
    cliente_nombre: 'Cliente Test',
    cliente_cuit: '20123456789',
    cliente_mail: 'cliente@test.com',
    email: 'cliente@test.com',
    telefono: '1111111111',
    calle: 'Calle',
    ciudad: 'Ciudad',
    region: 'Region',
    pais: 'AR',
    codigo_postal: '1000',
    mobile: '1111111111',
    total: 0,
    productos: [],
    billing_address: {
      street: 'Calle',
      number: '123',
      city: 'Ciudad',
      region: 'Region',
      country: 'AR',
      postal_code: '1000',
    },
    tipo_envio: 'pickup',
    costo_envio: 0,
    observaciones: '',
    metodo_pago: 'online',
    ...overrides,
  });

  const itemConPrecio = (
    id: string,
    precioVta: string,
    moneda = 'PES',
    cotizacion = '1',
    grupo: string | null = null,
    descripcion = `Descripcion ${id}`,
    preciosExtra: Array<{ lista: string; precioVta: string }> = [],
  ) => ({
    id,
    descripcion,
    grupo,
    stkPrecios: [
      {
        lista: 'MINORISTA',
        precioVta,
        moneda: {
          id: moneda,
          cotizacion,
        },
      },
      ...preciosExtra.map((precio) => ({
        lista: precio.lista,
        precioVta: precio.precioVta,
        moneda: {
          id: moneda,
          cotizacion,
        },
      })),
    ],
  });

  beforeEach(() => {
    jest.clearAllMocks();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    service = new PedidoService(
      createRepo as any,
      new ErpResolver(
        new NgErpAdapter(
          {} as any, stockService as any, vtaComprobanteService as any,
          cobrosService as any, vtaClienteService as any,
          stkItemRepo as any, stkAtributoNodoRepo as any,
        ),
      ),
      configService as any,
      mailerService as any,
      whatsappService as any,
      telegramService as any,
      cuponService as any,
      deliveryConfigService as any,
      wgOutbox as unknown as ErpOutboxService,
    );
    jest
      .spyOn(service, 'generarIntencionDePago')
      .mockResolvedValue('https://nave.test/checkout');
  });

  describe('contacto de checkout', () => {
    it.each(['online', 'transfer'] as const)('usa el contacto resuelto en pedido y pago %s y actualiza la ficha', async (metodo_pago) => {
      const actualizacion = { id: '20-12345678-9', cambios: { email: 'nuevo@example.com' } };
      vtaClienteService.resolverContactoCheckout.mockResolvedValue({
        email: 'nuevo@example.com', telefono: '5492615551234', clienteId: actualizacion.id, actualizacion,
      });
      stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM', '100'));
      vtaComprobanteService.crearDesdePedido.mockResolvedValue({ tipo: 'FX', comprobante: 'X 1' });
      const { pedido } = await service.crear(dtoBase({
        metodo_pago,
        total: 100,
        contacto: { email: { usarExistente: false, valor: 'nuevo@example.com' }, telefono: { usarExistente: true } },
        email: undefined!, cliente_mail: undefined!, telefono: undefined!, mobile: undefined!,
        productos: [{ nombre: 'ITEM', cantidad: 1 }],
      }));
      expect(pedido).toMatchObject({ cliente_mail: 'nuevo@example.com', telefono: '****1234' });
      expect(createRepo.create).toHaveBeenCalledWith(expect.objectContaining({
        cliente_mail: 'nuevo@example.com', telefono: '5492615551234', cliente_cuit: actualizacion.id,
      }));
      expect(vtaClienteService.actualizarContactoCheckout).toHaveBeenCalledWith(actualizacion);
      if (metodo_pago === 'online') {
        expect(service.generarIntencionDePago).toHaveBeenCalledWith(expect.objectContaining({
          email: 'nuevo@example.com', cliente_mail: 'nuevo@example.com',
          telefono: '5492615551234', mobile: '5492615551234',
        }));
      }
    });

    it('rechaza mascaras del flujo anterior antes de reservar stock', async () => {
      await expect(service.crear(dtoBase({
        telefono: '****1234', productos: [{ nombre: 'ITEM', cantidad: 1 }],
      }))).rejects.toThrow(BadRequestException);
      expect(stockService.reservarStockLote).not.toHaveBeenCalled();
    });

    it('conserva ambos contactos sin actualizar ficha ni revelarlos en la respuesta', async () => {
      vtaClienteService.resolverContactoCheckout.mockResolvedValue({
        email: 'guardado@example.com', telefono: '5492615551234',
        clienteId: '20123456789', actualizacion: null,
      });
      stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM', '100'));
      const { pedido } = await service.crear(dtoBase({
        total: 100, contacto: { email: { usarExistente: true }, telefono: { usarExistente: true } },
        productos: [{ nombre: 'ITEM', cantidad: 1 }],
      }));
      expect(vtaClienteService.actualizarContactoCheckout).not.toHaveBeenCalled();
      expect(pedido).toMatchObject({ cliente_mail: 'n***@e***.***', telefono: '****1234' });
      expect(createRepo.create).toHaveBeenCalledWith(expect.objectContaining({
        cliente_mail: 'guardado@example.com', telefono: '5492615551234',
      }));
    });

    it('rechaza conservar contactos ausentes antes de reservar stock', async () => {
      vtaClienteService.resolverContactoCheckout.mockRejectedValueOnce(new BadRequestException('Sin email'));
      await expect(service.crear(dtoBase({
        contacto: { email: { usarExistente: true } },
        productos: [{ nombre: 'ITEM', cantidad: 1 }],
      }))).rejects.toThrow(BadRequestException);
      expect(stockService.reservarStockLote).not.toHaveBeenCalled();
    });
  });

  describe('complementos y combos', () => {
    const grupo = 'COMPLEMENTOS PARA IMPRESION 3D';
    beforeEach(() => {
      vtaComprobanteService.crearDesdePedido.mockResolvedValue({
        tipo: 'FX',
        comprobante: 'X 1',
      });
    });
    const preparar = (precios: Record<string, string> = {}) => {
      stkItemRepo.findOne.mockImplementation(async ({ where }) =>
        itemConPrecio(
          where.id,
          precios[where.id] ?? '10000',
          'PES',
          '1',
          grupo,
          `Descripcion ${where.id}`,
          [
            {
              lista: 'MINORISTA CON IVA',
              precioVta: precios[where.id] ?? '10000',
            },
          ],
        ),
      );
    };
    const comprar = (
      productos: CreatePedidoDto['productos'],
      opciones: Partial<CreatePedidoDto> = {},
    ) =>
      service.crear(
        dtoBase({
          total: undefined,
          metodo_pago: 'transfer',
          productos,
          ...opciones,
        }),
      );

    it('lee stock real tras la reserva y tras el comprobante en ese orden', async () => {
      preparar();
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      try {
        stockService.findOne.mockImplementation(async () => ({
          cantidad: vtaComprobanteService.crearDesdePedido.mock.calls.length
            ? '18.0000'
            : '19.0000',
          comprometido: '1.0000',
        }));
        const { pedido } = await comprar([
          { nombre: 'HB-LAPIZ3D-BLANCO', cantidad: 1 },
        ]);
        const observaciones = logSpy.mock.calls
          .map(([msg]) => String(msg))
          .filter((msg) => msg.startsWith('STOCK_PEDIDO_OBSERVADO '))
          .map((msg) =>
            JSON.parse(msg.slice('STOCK_PEDIDO_OBSERVADO '.length)),
          );
        expect(observaciones).toEqual([
          expect.objectContaining({
            pedido: pedido.external_id,
            etapa: 'DESPUES_RESERVA',
            item: 'HB-LAPIZ3D-BLANCO',
            deposito: 'DEPOSITO',
            cantidad: '19.0000',
            comprometido: '1.0000',
            comprobante: null,
          }),
          expect.objectContaining({
            pedido: pedido.external_id,
            etapa: 'DESPUES_COMPROBANTE',
            cantidad: '18.0000',
            comprometido: '1.0000',
            comprobante: { tipo: 'FX', numero: 'X 1' },
          }),
        ]);
        expect(stockService.findOne).toHaveBeenCalledTimes(2);
        expect(stockService.findOne).toHaveBeenCalledWith(
          'HB-LAPIZ3D-BLANCO',
          'DEPOSITO',
        );
        expect(stockService.liberarStockLote).not.toHaveBeenCalled();
      } finally {
        logSpy.mockRestore();
      }
    });

    it('un fallo de lectura diagnostica no impide crear el pedido ni libera stock', async () => {
      preparar();
      stockService.findOne.mockRejectedValue(new Error('lectura fallida'));
      const { pedido } = await comprar([
        { nombre: 'HB-LAPIZ3D-BLANCO', cantidad: 1 },
      ]);
      expect(pedido.comprobante_numero).toBe('X 1');
      expect(stockService.findOne).toHaveBeenCalledTimes(2);
      expect(
        warnSpy.mock.calls.filter(([msg]) =>
          String(msg).startsWith('STOCK_PEDIDO_LECTURA_FALLIDA '),
        ),
      ).toHaveLength(2);
      expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    });

    it('no agrega estas lecturas al crear un pedido online', async () => {
      preparar();
      await comprar([{ nombre: 'HB-LAPIZ3D-BLANCO', cantidad: 1 }], {
        metodo_pago: 'online',
      });
      expect(stockService.findOne).not.toHaveBeenCalled();
    });

    it('lee una vez cada SKU y deposito aunque existan renglones repetidos', async () => {
      const reservas = [
        { item: 'INS-MATE-BLAN', deposito: 'GARAGE', cantidad: 1 },
        { item: 'INS-MATE-BLAN', deposito: 'GARAGE', cantidad: 2 },
        { item: 'INS-MATE-BLAN', deposito: 'LOCAL', cantidad: 1 },
        { item: 'ENVIO', deposito: 'ENV', cantidad: 1 },
      ];
      await (service as any).registrarStockObservado(
        (service as any).erpResolver.resolver('NG'),
        'pedido-test',
        reservas,
        'DESPUES_RESERVA',
      );
      expect(stockService.findOne.mock.calls).toEqual([
        ['INS-MATE-BLAN', 'GARAGE'],
        ['INS-MATE-BLAN', 'LOCAL'],
      ]);
    });

    it.each(['transfer', 'online'] as const)(
      'aplica 6,38%% a todos los colores de lapiz 3D solo por transferencia: %s',
      async (metodo_pago) => {
        preparar();
        const { pedido } = await comprar(
          [
            { nombre: 'HB-LAPIZ3D-BLANCO', cantidad: 1 },
            { nombre: 'HB-LAPIZ3D-NEGRO', cantidad: 10 },
          ],
          { metodo_pago },
        );
        expect(pedido.productos.map((p) => p.ajuste_porcentaje)).toEqual(
          metodo_pago === 'transfer' ? [6.38, 6.38] : [null, null],
        );
        expect(pedido.productos.map((p) => p.subtotal)).toEqual(
          metodo_pago === 'transfer' ? [9362, 93620] : [10000, 100000],
        );
      },
    );

    it('suma colores y lineas repetidas pero separa capacidades de vaso', async () => {
      preparar();
      const { pedido } = await comprar([
        { nombre: 'INS-MATE-BLAN', cantidad: 3 },
        { nombre: 'INS-MATE-NEGR', cantidad: 4 },
        { nombre: 'INS-MATE-BLAN', cantidad: 3 },
        { nombre: 'VASO-ALUM-500ML', cantidad: 5 },
        { nombre: 'VASO-ALUM-600ML', cantidad: 5 },
        { nombre: 'INS-TAZA-NEGR', cantidad: 10 },
        { nombre: 'ADH-CIANO-M100', cantidad: 11 },
      ]);
      expect(pedido.productos.map((p) => p.ajuste_porcentaje)).toEqual([
        14.3, 14.3, null, null, 12.5, null,
      ]);
      expect(pedido.productos[4].subtotal).toBe(87500);
      expect(pedido.erp_camino).toBe('NG');
      expect(createRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ erp_camino: 'NG' }),
      );
    });

    it.each([
      [1, null, 10000],
      [10, 9.1, 90900],
    ])(
      'aplica al mate aluminio el tramo de %s unidades',
      async (cantidad, porcentaje, subtotal) => {
        preparar();
        const { pedido } = await comprar([
          { nombre: 'MATE-ALUM-140', cantidad },
        ]);
        expect(pedido.productos[0].ajuste_porcentaje).toBe(porcentaje);
        expect(pedido.productos[0].subtotal).toBe(subtotal);
      },
    );

    it.each([1, 9, 10])(
      'aplica el tramo correcto para %s pares',
      async (cantidad) => {
        preparar();
        const { pedido } = await comprar([
          { nombre: 'INS-MATE-BLAN', cantidad },
          { nombre: 'INS-BOMB-NEGR', cantidad },
        ]);
        const porcentaje = cantidad >= 10 ? 23.5 : 11.7;
        expect(pedido.productos.map((p) => p.ajuste_porcentaje)).toEqual([
          porcentaje,
          porcentaje,
        ]);
        expect(pedido.total).toBe(cantidad * 20000 * (1 - porcentaje / 100));
        expect(stockService.reservarStockLote).toHaveBeenCalledWith(
          [
            { item: 'INS-MATE-BLAN', cantidad },
            { item: 'INS-BOMB-NEGR', cantidad },
          ],
          { externalId: 'pedidotestid' },
        );
      },
    );

    it('divide sobrantes, valida importes agregados y conserva cantidades', async () => {
      preparar();
      const { pedido } = await comprar(
        [
          {
            nombre: 'INS-MATE-BLAN',
            cantidad: 12,
            subtotal: 93640,
            precio_unitario: 7803,
          },
          { nombre: 'INS-BOMB-NEGR', cantidad: 10, subtotal: 76500 },
        ],
        { total: 170140 },
      );
      expect(
        pedido.productos.map((p) => [
          p.nombre,
          p.cantidad,
          p.ajuste_porcentaje,
        ]),
      ).toEqual([
        ['INS-MATE-BLAN', 10, 23.5],
        ['INS-MATE-BLAN', 2, 14.3],
        ['INS-BOMB-NEGR', 10, 23.5],
      ]);
      expect(stockService.reservarStockLote).toHaveBeenCalledWith(
        [
          { item: 'INS-MATE-BLAN', cantidad: 10 },
          { item: 'INS-MATE-BLAN', cantidad: 2 },
          { item: 'INS-BOMB-NEGR', cantidad: 10 },
        ],
        { externalId: 'pedidotestid' },
      );
      expect(
        pedido.productos.every((p) => p.deposito_reserva === 'DEPOSITO'),
      ).toBe(true);
    });

    it('elige los mates que mas ahorran y no depende del orden', async () => {
      preparar({ 'INS-MATE-BLAN': '10000', 'INS-MATE-NEGR': '50000' });
      const productos = [
        { nombre: 'INS-MATE-NEGR', cantidad: 5 },
        { nombre: 'INS-MATE-BLAN', cantidad: 5 },
        { nombre: 'INS-BOMB-NEGR', cantidad: 3 },
      ];
      const primero = (await comprar(productos)).pedido;
      const segundo = (await comprar([...productos].reverse())).pedido;
      expect(primero.total).toBe(segundo.total);
      expect(
        primero.productos
          .filter((p) => p.ajuste_porcentaje === 11.7)
          .map((p) => p.nombre)
          .sort(),
      ).toEqual(['INS-BOMB-NEGR', 'INS-MATE-BLAN']);
    });

    it('conserva el descuento individual cuando el combo cuesta mas', async () => {
      preparar({ 'INS-MATE-BLAN': '10000', 'INS-BOMB-NEGR': '100' });
      const { pedido } = await comprar([
        { nombre: 'INS-MATE-BLAN', cantidad: 10 },
        { nombre: 'INS-BOMB-NEGR', cantidad: 1 },
      ]);
      expect(pedido.total).toBe(85800);
      expect(pedido.productos.map((p) => p.ajuste_porcentaje)).toEqual([
        14.3, null,
      ]);
    });

    it('conserva el menor total con precios bajos y redondeo', async () => {
      preparar({ 'INS-MATE-BLAN': '2', 'INS-BOMB-NEGR': '1' });
      const { pedido } = await comprar([
        { nombre: 'INS-MATE-BLAN', cantidad: 12 },
        { nombre: 'INS-BOMB-NEGR', cantidad: 15 },
      ]);
      expect(pedido.total).toBe(30);
      expect(
        pedido.productos
          .filter((p) => p.ajuste_porcentaje === 23.5)
          .map((p) => p.cantidad),
      ).toEqual([12, 12]);
    });

    it('elige la distribucion de colores con menor total despues de redondear', async () => {
      preparar({
        'INS-MATE-BLAN': '6',
        'INS-MATE-NEGR': '7',
        'INS-BOMB-NEGR': '1',
      });
      const productos = [
        { nombre: 'INS-MATE-BLAN', cantidad: 3 },
        { nombre: 'INS-MATE-NEGR', cantidad: 6 },
        { nombre: 'INS-MATE-BLAN', cantidad: 3 },
        { nombre: 'INS-BOMB-NEGR', cantidad: 10 },
      ];
      const primero = (await comprar(productos)).pedido;
      const segundo = (await comprar([...productos].reverse())).pedido;
      let minimo =
        Math.round(6 * 6 * 0.857) +
        Math.round(7 * 6 * 0.857) +
        Math.round(10);
      for (let blancos = 0; blancos <= 6; blancos++) {
        for (let negros = 0; negros <= 6; negros++) {
          const pares = blancos + negros;
          if (!pares || pares > 10) continue;
          const factor = pares >= 10 ? 0.765 : 0.883;
          minimo = Math.min(
            minimo,
            Math.round(6 * blancos * factor) +
              Math.round(6 * (6 - blancos) * 0.857) +
              Math.round(7 * negros * factor) +
              Math.round(7 * (6 - negros) * 0.857) +
              Math.round(pares * factor) +
              Math.round(10 - pares),
          );
        }
      }
      expect(primero.total).toBe(minimo);
      expect(segundo.total).toBe(minimo);
    });

    it('compara el cupon contra el combo sin acumularlos', async () => {
      preparar();
      cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
        porcentajeAplicado: 20,
      });
      const productos = [
        { nombre: 'INS-MATE-BLAN', cantidad: 1 },
        { nombre: 'INS-BOMB-NEGR', cantidad: 1 },
      ];
      const individual = (await comprar(productos, { codigo_cupon: 'CUPON' }))
        .pedido;
      expect(individual.productos.map((p) => p.ajuste_porcentaje)).toEqual([
        20, 20,
      ]);
      const combo = (
        await comprar(
          productos.map((p) => ({ ...p, cantidad: 10 })),
          { codigo_cupon: 'CUPON' },
        )
      ).pedido;
      expect(combo.productos.map((p) => p.ajuste_porcentaje)).toEqual([23.5, 23.5]);
      expect(combo.descuento_cupon).toBeUndefined();
      cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
        porcentajeAplicado: 40,
      });
      const cuponMayor = (
        await comprar(
          productos.map((p) => ({ ...p, cantidad: 10 })),
          { codigo_cupon: 'CUPON' },
        )
      ).pedido;
      expect(cuponMayor.productos.map((p) => p.ajuste_porcentaje)).toEqual([
        40, 40,
      ]);
    });

    it('calcula factura y valida el precio agregado del SKU dividido', async () => {
      preparar();
      const { pedido } = await comprar(
        [
          {
            nombre: 'INS-MATE-BLAN',
            cantidad: 2,
            precio_unitario: 11392.15,
            subtotal: 24200,
          },
          { nombre: 'INS-BOMB-NEGR', cantidad: 1 },
        ],
        { factura_tipo: 'B', total: 33468.6 },
      );
      expect(pedido.total).toBe(33468.6);
      expect(pedido.productos.map((p) => p.subtotal)).toEqual([
        8830, 10000, 8830,
      ]);
    });

    it('no aplica descuentos automaticos en online y rechaza totales incorrectos', async () => {
      preparar();
      const productos = [
        { nombre: 'INS-MATE-BLAN', cantidad: 10 },
        { nombre: 'INS-BOMB-NEGR', cantidad: 10 },
      ];
      const { pedido } = await comprar(productos, { metodo_pago: 'online' });
      expect(pedido.total).toBe(200000);
      expect(pedido.productos.every((p) => p.ajuste_porcentaje === null)).toBe(
        true,
      );
      await expect(comprar(productos, { total: 1 })).rejects.toMatchObject({
        response: { code: 'ERR_ORDER_TOTAL_MISMATCH' },
      });
    });

    it.each(['aprobar', 'cancelar'])(
      'conserva el stock de lineas divididas al %s',
      async (accion) => {
        preparar();
        const { pedido } = await comprar([
          { nombre: 'INS-MATE-BLAN', cantidad: 12 },
          { nombre: 'INS-BOMB-NEGR', cantidad: 10 },
        ]);
        createRepo.findOne.mockResolvedValue(pedido);
        const solicitudes = [
          { item: 'INS-MATE-BLAN', cantidad: 10, deposito: 'DEPOSITO' },
          { item: 'INS-MATE-BLAN', cantidad: 2, deposito: 'DEPOSITO' },
          { item: 'INS-BOMB-NEGR', cantidad: 10, deposito: 'DEPOSITO' },
        ];
        if (accion === 'aprobar') {
          await service.aprobarTransferencia(pedido.external_id);
          expect(stockService.confirmarStockLote).toHaveBeenCalledTimes(1);
          expect(stockService.liberarStockLote).not.toHaveBeenCalled();
        } else {
          await service.cancelarPedidoPendiente(pedido.external_id);
          expect(stockService.liberarStockLote).toHaveBeenCalledWith(
            solicitudes,
            'reserva-test',
            'Pedido cancelado por administracion',
          );
        }
      },
    );
  });

  it.each(['online', 'transfer'] as const)('guarda la propiedad con el INSERT NG %s, sin delegarla al body', async metodo_pago => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM', '100'));
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({ tipo: 'FX', comprobante: 'X 1' });
    const owner = 'a'.repeat(64);
    await service.crear(dtoBase({ metodo_pago, total: 100, productos: [{ nombre: 'ITEM', cantidad: 1 }] }), owner);
    expect(createRepo.create).toHaveBeenCalledWith(expect.objectContaining({ consumidor_hash: owner, erp_camino: 'NG' }));
    expect(createRepo.save).toHaveBeenCalledWith(expect.objectContaining({ consumidor_hash: owner }));
  });

  it('recalcula precio en pesos y redondea normal al peso', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-1', '10.01'));

    const dto = dtoBase({
      total: 10,
      productos: [
        {
          nombre: 'ITEM-1',
          cantidad: 1,
          precio_unitario: 10,
          subtotal: 10,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.total).toBe(10);
    expect(pedido.productos[0].precio_unitario).toBe(10);
    expect(pedido.productos[0].subtotal).toBe(10);
    expect(service.generarIntencionDePago).toHaveBeenCalledWith(
      expect.objectContaining({
        total: 10,
        productos: [
          expect.objectContaining({
            precio_unitario: 10,
            subtotal: 10,
          }),
        ],
      }),
    );
  });

  it('no guarda datos de factura cuando no se requiere factura', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-SIN-FAC', '100'));

    const dto = dtoBase({
      total: 100,
      productos: [
        {
          nombre: 'ITEM-SIN-FAC',
          cantidad: 1,
          precio_unitario: 100,
          subtotal: 100,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.total).toBe(100);
    expect(pedido.factura_tipo).toBeNull();
    expect(pedido.factura_iva_porcentaje).toBeNull();
    expect(pedido.factura_iva_importe).toBeNull();
  });

  it('suma 21% al total y guarda factura A', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        'ITEM-FAC-A',
        '100',
        'PES',
        '1',
        null,
        'Descripcion ITEM-FAC-A',
        [{ lista: 'MINORISTA CON IVA', precioVta: '100' }],
      ),
    );

    const dto = dtoBase({
      factura_tipo: 'A',
      total: 121,
      productos: [
        {
          nombre: 'ITEM-FAC-A',
          cantidad: 1,
          precio_unitario: 121,
          subtotal: 121,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.total).toBe(121);
    expect(pedido.factura_tipo).toBe('A');
    expect(pedido.factura_iva_porcentaje).toBe(21);
    expect(pedido.factura_iva_importe).toBe(21);
    expect(service.generarIntencionDePago).toHaveBeenCalledWith(
      expect.objectContaining({
        total: 121,
      }),
    );
  });

  it('suma 21% al total y guarda factura B', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        'ITEM-FAC-B',
        '100',
        'PES',
        '1',
        null,
        'Descripcion ITEM-FAC-B',
        [{ lista: 'MINORISTA CON IVA', precioVta: '100' }],
      ),
    );

    const dto = dtoBase({
      factura_tipo: 'B',
      total: 121,
      productos: [
        {
          nombre: 'ITEM-FAC-B',
          cantidad: 1,
          precio_unitario: 121,
          subtotal: 121,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.total).toBe(121);
    expect(pedido.factura_tipo).toBe('B');
    expect(pedido.factura_iva_porcentaje).toBe(21);
    expect(pedido.factura_iva_importe).toBe(21);
  });

  it('calcula el IVA de cabecera sobre productos y envio', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'ITEM-FAC-1',
          '100',
          'PES',
          '1',
          null,
          'Descripcion ITEM-FAC-1',
          [{ lista: 'MINORISTA CON IVA', precioVta: '100' }],
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'ITEM-FAC-2',
          '100',
          'PES',
          '1',
          null,
          'Descripcion ITEM-FAC-2',
          [{ lista: 'MINORISTA CON IVA', precioVta: '100' }],
        ),
      );

    const dto = dtoBase({
      factura_tipo: 'A',
      tipo_envio: 'shipping',
      costo_envio: 100,
      total: 363,
      productos: [
        {
          nombre: 'ITEM-FAC-1',
          cantidad: 1,
          precio_unitario: 121,
          subtotal: 121,
        },
        {
          nombre: 'ITEM-FAC-2',
          cantidad: 1,
          precio_unitario: 121,
          subtotal: 121,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.total).toBe(363);
    expect(pedido.factura_iva_importe).toBe(63);
    expect(service.generarIntencionDePago).toHaveBeenCalledWith(
      expect.objectContaining({
        costo_envio: 100,
        total: 363,
      }),
    );
  });

  it('acepta subtotal bruto con IVA cuando factura y ajuste_porcentaje vienen del frontend', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        '3X-PLAF-1KG-VEMA',
        '28822',
        'PES',
        '1',
        'FILAMENTOS',
        'Descripcion 3X-PLAF-1KG-VEMA',
        [{ lista: 'MINORISTA CON IVA', precioVta: '28822' }],
      ),
    );
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({
      tipo: 'FB',
      comprobante: 'B 00001 00000001',
    });

    const dto = dtoBase({
      factura_tipo: 'B',
      metodo_pago: 'transfer',
      total: 29644,
      productos: [
        {
          nombre: '3X-PLAF-1KG-VEMA',
          cantidad: 1,
          precio_unitario: 29644,
          subtotal: 34875,
          ajuste_porcentaje: 15,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(24499);
    expect(pedido.productos[0].subtotal).toBe(24499);
    expect(pedido.factura_iva_importe).toBe(5144.79);
    expect(pedido.total).toBe(29643.79);
  });

  it('calcula factura como Nacional: IVA primero y descuento despues', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        '3N-PLA-1KG-BLAN',
        '21764',
        'PES',
        '1',
        'FILAMENTOS',
        'Descripcion 3N-PLA-1KG-BLAN',
        [{ lista: 'MINORISTA CON IVA', precioVta: '21764' }],
      ),
    );
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({
      tipo: 'FA',
      comprobante: 'A 00005 00000001',
    });

    const dto = dtoBase({
      factura_tipo: 'A',
      metodo_pago: 'transfer',
      total: 22385,
      productos: [
        {
          nombre: '3N-PLA-1KG-BLAN',
          cantidad: 1,
          precio_unitario: 22385,
          subtotal: 26335.3,
          ajuste_porcentaje: 15,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(18500);
    expect(pedido.productos[0].subtotal).toBe(18500);
    expect(pedido.factura_iva_importe).toBe(3885);
    expect(pedido.total).toBe(22385);
  });

  it('calcula lineas de factura como Nacional con descuento 17%', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          '3N-PLA-1KG-AMAR',
          '23528',
          'PES',
          '1',
          'FILAMENTOS',
          'Descripcion 3N-PLA-1KG-AMAR',
          [{ lista: 'MINORISTA CON IVA', precioVta: '23528' }],
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'EG-PLA-1KG-AZOS',
          '32352',
          'PES',
          '1',
          'FILAMENTOS',
          'Descripcion EG-PLA-1KG-AZOS',
          [{ lista: 'MINORISTA CON IVA', precioVta: '32352' }],
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'FM-PLA-1KG-GRMA',
          '30587',
          'PES',
          '1',
          'FILAMENTOS',
          'Descripcion FM-PLA-1KG-GRMA',
          [{ lista: 'MINORISTA CON IVA', precioVta: '30587' }],
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'FM-PLA-1KG-AMAR',
          '30587',
          'PES',
          '1',
          'FILAMENTOS',
          'Descripcion FM-PLA-1KG-AMAR',
          [{ lista: 'MINORISTA CON IVA', precioVta: '30587' }],
        ),
      );
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({
      tipo: 'FA',
      comprobante: 'A 00005 00000001',
    });

    const dto = dtoBase({
      factura_tipo: 'A',
      metodo_pago: 'transfer',
      total: 141187.64,
      productos: [
        {
          nombre: '3N-PLA-1KG-AMAR',
          cantidad: 2,
          precio_unitario: 23628.88,
          subtotal: 56937.76,
          ajuste_porcentaje: 17,
        },
        {
          nombre: 'EG-PLA-1KG-AZOS',
          cantidad: 1,
          precio_unitario: 32490.92,
          subtotal: 39145.92,
          ajuste_porcentaje: 17,
        },
        {
          nombre: 'FM-PLA-1KG-GRMA',
          cantidad: 1,
          precio_unitario: 30719.48,
          subtotal: 37010.84,
          ajuste_porcentaje: 17,
        },
        {
          nombre: 'FM-PLA-1KG-AMAR',
          cantidad: 1,
          precio_unitario: 30719.48,
          subtotal: 37010.84,
          ajuste_porcentaje: 17,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos.map((producto) => producto.subtotal)).toEqual([
      39056, 26852, 25388, 25388,
    ]);
    expect(pedido.factura_iva_importe).toBe(24503.64);
    expect(pedido.total).toBe(141187.64);
  });

  it('rechaza total sin IVA cuando se requiere factura', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        'ITEM-FAC-MAL',
        '100',
        'PES',
        '1',
        null,
        'Descripcion ITEM-FAC-MAL',
        [{ lista: 'MINORISTA CON IVA', precioVta: '100' }],
      ),
    );

    const dto = dtoBase({
      factura_tipo: 'A',
      total: 100,
      productos: [
        {
          nombre: 'ITEM-FAC-MAL',
          cantidad: 1,
          precio_unitario: 121,
          subtotal: 121,
        },
      ],
    });

    const crearPedido = service.crear(dto);

    await expect(crearPedido).rejects.toThrow(BadRequestException);
    await expect(crearPedido).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'ERR_ORDER_TOTAL_MISMATCH',
        expected: expect.objectContaining({ total: 121 }),
        received: expect.objectContaining({ total: 100 }),
      }),
    });
    expect(stockService.reservarStock).not.toHaveBeenCalled();
  });

  it('guarda por separado la direccion del cliente y la resuelta por Maps', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-1', '10.01'));

    const dto = dtoBase({
      calle: 'Direccion Parcial',
      ciudad: 'Ciudad Real',
      region: 'Provincia Real',
      pais: 'AR',
      codigo_postal: '2000',
      direccion: 'Direccion Real 456, M2000 Ciudad Real, Argentina',
      direccion_link: 'https://maps.google.com/?q=Direccion+Real+456',
      billing_address: {
        street: 'Billing Street',
        number: '999',
        city: 'Billing City',
        region: 'Billing Region',
        country: 'BR',
        postal_code: '9999',
      },
      tipo_envio: 'shipping',
      total: 10,
      productos: [
        {
          nombre: 'ITEM-1',
          cantidad: 1,
          precio_unitario: 10,
          subtotal: 10,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.cliente_ubicacion).toBe(
      'Direccion Real 456, M2000 Ciudad Real, Argentina',
    );
    expect(pedido.cliente_direccion).toBe(
      'Billing Street 999, Billing City, Billing Region, BR, 9999',
    );
    expect(pedido.cliente_direccion_link).toBe(
      'https://maps.google.com/?q=Direccion+Real+456',
    );
    expect(vtaClienteService.saveDireccionLink).toHaveBeenCalledWith(
      '20123456789',
      {
        link: 'https://maps.google.com/?q=Direccion+Real+456',
        direccionTexto: 'Direccion Real 456, M2000 Ciudad Real, Argentina',
        etiqueta: 'checkout',
      },
    );
  });

  it('guarda el link en el pedido sin actualizar cliente_direccion_link si no es shipping', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-1', '10.01'));

    const dto = dtoBase({
      direccion_link: ' https://maps.google.com/?q=Pickup ',
      total: 10,
      productos: [
        {
          nombre: 'ITEM-1',
          cantidad: 1,
          precio_unitario: 10,
          subtotal: 10,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.cliente_direccion_link).toBe(
      'https://maps.google.com/?q=Pickup',
    );
    expect(vtaClienteService.saveDireccionLink).not.toHaveBeenCalled();
  });

  it('cotiza dolares solo para moneda DOL y redondea normal', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio('ITEM-USD', '10.01', 'DOL', '1000.25'),
    );

    const dto = dtoBase({
      total: 10013,
      productos: [
        {
          nombre: 'ITEM-USD',
          cantidad: 1,
          precio_unitario: 10013,
          subtotal: 10013,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(10013);
    expect(pedido.total).toBe(10013);
  });

  it('redondea .49 hacia abajo y .50 hacia arriba', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(itemConPrecio('ITEM-BAJA', '10.49'))
      .mockResolvedValueOnce(itemConPrecio('ITEM-SUBE', '10.50'));

    const dto = dtoBase({
      total: 21,
      productos: [
        {
          nombre: 'ITEM-BAJA',
          cantidad: 1,
          precio_unitario: 10,
          subtotal: 10,
        },
        {
          nombre: 'ITEM-SUBE',
          cantidad: 1,
          precio_unitario: 11,
          subtotal: 11,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(10);
    expect(pedido.productos[1].precio_unitario).toBe(11);
    expect(pedido.total).toBe(21);
  });

  it('mantiene descuento de filamento en transferencia si es mayor que el cupon y excluye envio de la base', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio('ITEM-2', '101', 'PES', '1', 'FILAMENTOS'),
    );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 10,
    });
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({
      tipo: 'FX',
      comprobante: '0003',
    });

    const dto = dtoBase({
      metodo_pago: 'transfer',
      codigo_cupon: 'CUPON10',
      descuento_cupon: 0,
      costo_envio: 50,
      total: 136,
      productos: [
        {
          nombre: 'ITEM-2',
          cantidad: 1,
          precio_unitario: 86,
          subtotal: 86,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(cuponService.resolverPorcentajePorModalidad).toHaveBeenCalledWith(
      'CUPON10',
      'CUENTA',
    );
    expect(pedido.productos[0].precio_unitario).toBe(86);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(15);
    expect(pedido.descuento_cupon).toBeUndefined();
    expect(pedido.total).toBe(136);
  });

  it('aplica solo el cupon cuando supera al descuento automatico de producto', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        'HB-PLA-1KG-AMAR',
        '19411',
        'PES',
        '1',
        'FILAMENTOS',
        'Filamento PLA 1kg amarillo',
      ),
    );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 20,
    });
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({
      tipo: 'FX',
      comprobante: '0002',
    });

    const productos = Array.from({ length: 6 }, () => ({
      nombre: 'HB-PLA-1KG-AMAR',
      cantidad: 1,
      precio_unitario: 15529,
      subtotal: 19411,
      ajuste_porcentaje: 20,
    }));

    const dto = dtoBase({
      metodo_pago: 'transfer',
      codigo_cupon: 'TEST',
      descuento_cupon: 23292,
      total: 93174,
      productos,
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos).toHaveLength(6);
    expect(pedido.productos[0].precio_unitario).toBe(15529);
    expect(pedido.productos[0].subtotal).toBe(15529);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(20);
    expect(pedido.descuento_cupon).toBe(23292);
    expect(pedido.total).toBe(93174);
  });

  it('acepta pedidos online sin precios y calcula importes desde DB sin descuento diferencial', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        '3N-PLA-1KG-NEGR',
        '100',
        'PES',
        '1',
        'FILAMENTOS',
        'Filamento PLA 1kg negro',
      ),
    );

    const dto = dtoBase({
      total: undefined,
      productos: [
        {
          nombre: '3N-PLA-1KG-NEGR',
          cantidad: 10,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(100);
    expect(pedido.productos[0].subtotal).toBe(1000);
    expect(pedido.productos[0].ajuste_porcentaje).toBeNull();
    expect(pedido.total).toBe(1000);
    expect(service.generarIntencionDePago).toHaveBeenCalledWith(
      expect.objectContaining({
        total: 1000,
        productos: [
          expect.objectContaining({
            precio_unitario: 100,
            subtotal: 1000,
          }),
        ],
      }),
    );
  });

  it('no aplica descuento base de filamento para pagos online', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        'GL-PLA-1KG-VAIN',
        '21175',
        'PES',
        '1',
        'FILAMENTOS',
        'Filamento PLA 1kg vainilla',
      ),
    );

    const dto = dtoBase({
      metodo_pago: 'online',
      total: 25174,
      costo_envio: 3999,
      productos: [
        {
          nombre: 'GL-PLA-1KG-VAIN',
          cantidad: 1,
          precio_unitario: 21175,
          subtotal: 21175,
          ajuste_porcentaje: 0,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(21175);
    expect(pedido.productos[0].ajuste_porcentaje).toBeNull();
    expect(pedido.costo_envio).toBe(3999);
    expect(pedido.total).toBe(25174);
  });

  it('no aplica descuento base a filamentos elegibles en online con menos de 5 unidades', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'G3-SILK-1KG-DORA',
          '32352',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento Silk 1kg dorado',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'HB-PLA-1KG-COBA',
          '19411',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg cobre',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'HB-PLA-1KG-PIMA',
          '19411',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg piel madera',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'HB-PLA-1KG-MARR',
          '19411',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg marron',
        ),
      );

    const dto = dtoBase({
      metodo_pago: 'online',
      total: 90585,
      productos: [
        {
          nombre: 'G3-SILK-1KG-DORA',
          cantidad: 1,
          precio_unitario: 32352,
          subtotal: 32352,
          ajuste_porcentaje: 0,
        },
        {
          nombre: 'HB-PLA-1KG-COBA',
          cantidad: 1,
          precio_unitario: 19411,
          subtotal: 19411,
          ajuste_porcentaje: 0,
        },
        {
          nombre: 'HB-PLA-1KG-PIMA',
          cantidad: 1,
          precio_unitario: 19411,
          subtotal: 19411,
          ajuste_porcentaje: 0,
        },
        {
          nombre: 'HB-PLA-1KG-MARR',
          cantidad: 1,
          precio_unitario: 19411,
          subtotal: 19411,
          ajuste_porcentaje: 0,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[1].precio_unitario).toBe(19411);
    expect(pedido.productos[1].ajuste_porcentaje).toBeNull();
    expect(pedido.productos[2].precio_unitario).toBe(19411);
    expect(pedido.productos[2].ajuste_porcentaje).toBeNull();
    expect(pedido.productos[3].precio_unitario).toBe(19411);
    expect(pedido.productos[3].ajuste_porcentaje).toBeNull();
    expect(pedido.total).toBe(90585);
  });

  it('no aplica descuento diferencial a filamentos elegibles en online aunque llegue a 5 unidades', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'G3-PLA1-1KG-NEGR',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg negro',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'G3-PLA2-1KG-AMFL',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg amarillo fluor',
        ),
      );

    const dto = dtoBase({
      metodo_pago: 'online',
      total: 500,
      productos: [
        {
          nombre: 'G3-PLA1-1KG-NEGR',
          cantidad: 3,
          precio_unitario: 100,
          subtotal: 300,
          ajuste_porcentaje: 0,
        },
        {
          nombre: 'G3-PLA2-1KG-AMFL',
          cantidad: 2,
          precio_unitario: 100,
          subtotal: 200,
          ajuste_porcentaje: 0,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(100);
    expect(pedido.productos[0].subtotal).toBe(300);
    expect(pedido.productos[0].ajuste_porcentaje).toBeNull();
    expect(pedido.productos[1].precio_unitario).toBe(100);
    expect(pedido.productos[1].subtotal).toBe(200);
    expect(pedido.productos[1].ajuste_porcentaje).toBeNull();
    expect(pedido.total).toBe(500);
  });

  it('deja envio gratis para shipping desde 10 kg aunque reciba costo de envio', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio('ITEM-10KG', '100', 'PES', '1', null, 'Producto 1kg'),
    );

    const dto = dtoBase({
      tipo_envio: 'shipping',
      costo_envio: 250,
      total: 1000,
      productos: [
        {
          nombre: 'ITEM-10KG',
          cantidad: 10,
          precio_unitario: 100,
          subtotal: 1000,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.costo_envio).toBe(0);
    expect(pedido.total).toBe(1000);
    expect(service.generarIntencionDePago).toHaveBeenCalledWith(
      expect.objectContaining({
        costo_envio: 0,
        total: 1000,
      }),
    );
  });

  it('conserva costo de envio para shipping con menos de 10 kg', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio('ITEM-9KG', '100', 'PES', '1', null, 'Producto 1kg'),
    );

    const dto = dtoBase({
      tipo_envio: 'shipping',
      costo_envio: 250,
      total: 1150,
      productos: [
        {
          nombre: 'ITEM-9KG',
          cantidad: 9,
          precio_unitario: 100,
          subtotal: 900,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.costo_envio).toBe(250);
    expect(pedido.total).toBe(1150);
    expect(service.generarIntencionDePago).toHaveBeenCalledWith(
      expect.objectContaining({
        costo_envio: 250,
        total: 1150,
      }),
    );
  });

  it('usa el producto ENV como costo de envio sin duplicarlo en el total', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'GL-PLA-1KG-VAIN',
          '21175',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg vainilla',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'ENV-07K-GM-DELIVERY',
          '3999',
          'PES',
          '1',
          null,
          'Envio delivery',
        ),
      );

    const dto = dtoBase({
      tipo_envio: 'shipping',
      costo_envio: 3999,
      total: 25174,
      productos: [
        {
          nombre: 'GL-PLA-1KG-VAIN',
          cantidad: 1,
          precio_unitario: 21175,
          subtotal: 21175,
        },
        {
          nombre: 'ENV-07K-GM-DELIVERY',
          cantidad: 1,
          precio_unitario: 3999,
          subtotal: 3999,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.costo_envio).toBe(3999);
    expect(pedido.total).toBe(25174);
    expect(service.generarIntencionDePago).toHaveBeenCalledWith(
      expect.objectContaining({
        costo_envio: 3999,
        total: 25174,
      }),
    );
  });

  it('valida y guarda la configuracion usada por una cotizacion extendida', async () => {
    deliveryConfigService.cotizarEnvio.mockResolvedValue({
      itemId: 'ENV-ZONA-EXTENDIDA',
      descripcion: 'Envio extendido',
      lista: 'MINORISTA',
      moneda: 'PES',
      precioVta: 5000,
      costoTotal: 5000,
      origen: 'delivery_config',
      deliveryConfigId: 7,
    });
    stkItemRepo.findOne
      .mockResolvedValueOnce(itemConPrecio('ITEM-EXT', '10000'))
      .mockResolvedValueOnce(
        itemConPrecio('ENV-ZONA-EXTENDIDA', '5000', 'PES', '1', null),
      );

    const { pedido } = await service.crear(
      dtoBase({
        tipo_envio: 'shipping',
        distancia_envio: 35,
        provincia_envio: 'Mendoza',
        departamento_envio: 'Capital',
        costo_envio: 5000,
        total: 15000,
        productos: [
          {
            nombre: 'ITEM-EXT',
            cantidad: 1,
            precio_unitario: 10000,
            subtotal: 10000,
          },
          {
            nombre: 'ENV-ZONA-EXTENDIDA',
            cantidad: 1,
            precio_unitario: 5000,
            subtotal: 5000,
          },
        ],
      }),
    );

    expect(deliveryConfigService.cotizarEnvio).toHaveBeenCalledWith(
      35,
      'Mendoza',
      'Capital',
    );
    expect(pedido).toEqual(
      expect.objectContaining({
        delivery_config_id: 7,
        distancia_envio: 35,
        provincia_envio: 'Mendoza',
        departamento_envio: 'Capital',
        costo_envio: 5000,
      }),
    );
  });

  it('rechaza un item de envio distinto al cotizado', async () => {
    deliveryConfigService.cotizarEnvio.mockResolvedValue({
      itemId: 'ENV-ZONA-CORRECTA',
      costoTotal: 5000,
      deliveryConfigId: 7,
    });

    await expect(
      service.crear(
        dtoBase({
          tipo_envio: 'shipping',
          distancia_envio: 35,
          costo_envio: 1000,
          productos: [
            {
              nombre: 'ENV-ZONA-BARATA',
              cantidad: 1,
              precio_unitario: 1000,
              subtotal: 1000,
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'ERR_DELIVERY_QUOTE_MISMATCH',
        expectedItem: 'ENV-ZONA-CORRECTA',
      }),
    });
    expect(stkItemRepo.findOne).not.toHaveBeenCalled();
  });

  it('no aplica cupon al producto ENV de envio', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'ITEM-CUPON',
          '100',
          'PES',
          '1',
          null,
          'Producto con cupon',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'ENV-09K-GM-DELIVERY',
          '50',
          'PES',
          '1',
          null,
          'Envio delivery',
        ),
      );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 20,
    });

    const dto = dtoBase({
      tipo_envio: 'shipping',
      metodo_pago: 'online',
      codigo_cupon: 'CUPON20',
      descuento_cupon: 20,
      costo_envio: 50,
      total: 130,
      productos: [
        {
          nombre: 'ITEM-CUPON',
          cantidad: 1,
          precio_unitario: 80,
          subtotal: 80,
          ajuste_porcentaje: 20,
        },
        {
          nombre: 'ENV-09K-GM-DELIVERY',
          cantidad: 1,
          precio_unitario: 50,
          subtotal: 50,
          ajuste_porcentaje: 0,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.descuento_cupon).toBe(20);
    expect(pedido.costo_envio).toBe(50);
    expect(pedido.total).toBe(130);
    expect(pedido.productos[0].precio_unitario).toBe(80);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(20);
    expect(pedido.productos[1].precio_unitario).toBe(50);
    expect(pedido.productos[1].subtotal).toBe(50);
    expect(pedido.productos[1].ajuste_porcentaje).toBeNull();
  });

  it('aplica cupon de filamento solo a productos FILAMENTOS', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'FIL-1',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg negro',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio('REP-1', '100', 'PES', '1', 'REPUESTOS'),
      );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 20,
      categoriaAplicable: 'filamento',
    });

    const dto = dtoBase({
      codigo_cupon: 'FIL20',
      descuento_cupon: 20,
      total: 180,
      productos: [
        {
          nombre: 'FIL-1',
          cantidad: 1,
          precio_unitario: 80,
          subtotal: 80,
          ajuste_porcentaje: 20,
        },
        {
          nombre: 'REP-1',
          cantidad: 1,
          precio_unitario: 100,
          subtotal: 100,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.descuento_cupon).toBe(20);
    expect(pedido.total).toBe(180);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(20);
    expect(pedido.productos[1].ajuste_porcentaje).toBeNull();
  });

  it('aplica cupon de filamento a productos FILAMENTO 3D del ERP', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        'GSB-PLA-1KG-AZUL',
        '100',
        'PES',
        '1',
        'FILAMENTO 3D',
        'GST3D Black | PLA+ | 1kg | Basico Nacional | Azul',
      ),
    );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 20,
      categoriaAplicable: 'filamento',
    });

    const dto = dtoBase({
      codigo_cupon: 'FIL20',
      descuento_cupon: 20,
      total: 80,
      productos: [
        {
          nombre: 'GSB-PLA-1KG-AZUL',
          cantidad: 1,
          precio_unitario: 80,
          subtotal: 80,
          ajuste_porcentaje: 20,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.descuento_cupon).toBe(20);
    expect(pedido.total).toBe(80);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(20);
  });

  it('aplica cupon de impresora solo a productos IMPRESORAS', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio('IMP-1', '100', 'PES', '1', 'IMPRESORAS'),
      )
      .mockResolvedValueOnce(
        itemConPrecio('REP-1', '100', 'PES', '1', 'REPUESTOS'),
      );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 20,
      categoriaAplicable: 'impresora',
    });

    const dto = dtoBase({
      codigo_cupon: 'IMP20',
      descuento_cupon: 20,
      total: 180,
      productos: [
        {
          nombre: 'IMP-1',
          cantidad: 1,
          precio_unitario: 80,
          subtotal: 80,
          ajuste_porcentaje: 20,
        },
        {
          nombre: 'REP-1',
          cantidad: 1,
          precio_unitario: 100,
          subtotal: 100,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.descuento_cupon).toBe(20);
    expect(pedido.total).toBe(180);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(20);
    expect(pedido.productos[1].ajuste_porcentaje).toBeNull();
  });

  it('aplica cupon de repuesto a productos que no son filamentos ni impresoras', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio('REP-1', '100', 'PES', '1', 'REPUESTOS'),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'FIL-1',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg blanco',
        ),
      );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 20,
      categoriaAplicable: 'repuesto',
    });

    const dto = dtoBase({
      codigo_cupon: 'REP20',
      descuento_cupon: 20,
      total: 180,
      productos: [
        {
          nombre: 'REP-1',
          cantidad: 1,
          precio_unitario: 80,
          subtotal: 80,
          ajuste_porcentaje: 20,
        },
        {
          nombre: 'FIL-1',
          cantidad: 1,
          precio_unitario: 100,
          subtotal: 100,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.descuento_cupon).toBe(20);
    expect(pedido.total).toBe(180);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(20);
    expect(pedido.productos[1].ajuste_porcentaje).toBeNull();
  });

  it('mantiene cupon general aplicado a todas las lineas no envio', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio('ITEM-1', '100', 'PES', '1', 'REPUESTOS'),
      )
      .mockResolvedValueOnce(
        itemConPrecio('ITEM-2', '100', 'PES', '1', 'IMPRESORAS'),
      );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 20,
      categoriaAplicable: null,
    });

    const dto = dtoBase({
      codigo_cupon: 'GENERAL20',
      descuento_cupon: 40,
      total: 160,
      productos: [
        {
          nombre: 'ITEM-1',
          cantidad: 1,
          precio_unitario: 80,
          subtotal: 80,
          ajuste_porcentaje: 20,
        },
        {
          nombre: 'ITEM-2',
          cantidad: 1,
          precio_unitario: 80,
          subtotal: 80,
          ajuste_porcentaje: 20,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.descuento_cupon).toBe(40);
    expect(pedido.total).toBe(160);
  });

  it('rechaza cupon especifico cuando no hay productos compatibles', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio('REP-1', '100', 'PES', '1', 'REPUESTOS'),
    );
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 20,
      categoriaAplicable: 'filamento',
    });

    const dto = dtoBase({
      codigo_cupon: 'FIL20',
      total: 100,
      productos: [
        {
          nombre: 'REP-1',
          cantidad: 1,
        },
      ],
    });

    await expect(service.crear(dto)).rejects.toThrow(
      'Cupon valido solo para productos de categoria filamento',
    );
    expect(stockService.reservarStock).not.toHaveBeenCalled();
  });

  it('bonifica el producto ENV al 100% cuando los productos llegan al peso de envio gratis', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio('ITEM-10KG', '100', 'PES', '1', null, 'Producto 1kg'),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'ENV-07K-GM-DELIVERY',
          '3999',
          'PES',
          '1',
          null,
          'Envio 7kg delivery',
        ),
      );

    const dto = dtoBase({
      tipo_envio: 'shipping',
      costo_envio: 3999,
      total: 1000,
      productos: [
        {
          nombre: 'ITEM-10KG',
          cantidad: 10,
          precio_unitario: 100,
          subtotal: 1000,
        },
        {
          nombre: 'ENV-07K-GM-DELIVERY',
          cantidad: 1,
          precio_unitario: 3999,
          subtotal: 0,
          ajuste_porcentaje: 100,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.costo_envio).toBe(0);
    expect(pedido.total).toBe(1000);
    expect(pedido.productos[1].precio_unitario).toBe(4999);
    expect(pedido.productos[1].subtotal).toBe(0);
    expect(pedido.productos[1].ajuste_porcentaje).toBe(100);
  });

  it.each([
    ['ENV-ZONA-EXTENDIDA', 7, null, 3999],
    ['ENV-40K-GM-DELIVERY', 7, null, 3999],
    ['ENV-40K-GM-DELIVERY', null, null, 4999],
    ['ENV-ZONA-EXTENDIDA', 7, 'A', 3999],
    ['ENV-40K-GM-DELIVERY', 7, 'A', 3999],
    ['ENV-40K-GM-DELIVERY', null, 'A', 4999],
  ] as const)(
    'calcula el recargo de %s con config %s y factura %s',
    async (itemEnvio, configId, facturaTipo, precioEsperado) => {
      deliveryConfigService.cotizarEnvio.mockResolvedValue({
        itemId: itemEnvio,
        deliveryConfigId: configId,
        origen: configId == null ? 'env' : 'delivery_config',
      });
      stkItemRepo.findOne
        .mockResolvedValueOnce(
          itemConPrecio('ITEM-1KG', '100', 'PES', '1', null, 'Producto 1kg', [
            { lista: 'MINORISTA CON IVA', precioVta: '100' },
          ]),
        )
        .mockResolvedValueOnce(
          itemConPrecio(itemEnvio, '3999', 'PES', '1', null, 'Envio', [
            { lista: 'MINORISTA CON IVA', precioVta: '3999' },
          ]),
        );

      const { pedido } = await service.crear(dtoBase({
        tipo_envio: 'shipping',
        distancia_envio: 35,
        factura_tipo: facturaTipo ?? undefined,
        costo_envio: 3999,
        total: facturaTipo ? 1210 : 1000,
        productos: [
          { nombre: 'ITEM-1KG', cantidad: 10 },
          { nombre: itemEnvio, cantidad: 1 },
        ],
      }));

      expect(pedido.delivery_config_id).toBe(configId);
      expect(pedido.costo_envio).toBe(0);
      expect(pedido.total).toBe(facturaTipo ? 1210 : 1000);
      expect(pedido.productos[1]).toEqual(expect.objectContaining({
        precio_unitario: precioEsperado,
        subtotal: 0,
        ajuste_porcentaje: 100,
      }));
    },
  );

  it('no usa los kilometros del producto ENV como peso para envio gratis', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio('ITEM-1KG', '19999', 'PES', '1', null, 'Producto 1kg'),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'ENV-11K-GM-DELIVERY',
          '5599',
          'PES',
          '1',
          null,
          'Envio 11km delivery',
        ),
      );

    const dto = dtoBase({
      tipo_envio: 'shipping',
      costo_envio: 5599,
      total: 25598,
      productos: [
        {
          nombre: 'ITEM-1KG',
          cantidad: 1,
          precio_unitario: 19999,
          subtotal: 19999,
        },
        {
          nombre: 'ENV-11K-GM-DELIVERY',
          cantidad: 1,
          precio_unitario: 5599,
          subtotal: 5599,
          ajuste_porcentaje: 0,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.costo_envio).toBe(5599);
    expect(pedido.total).toBe(25598);
    expect(pedido.productos[1].precio_unitario).toBe(5599);
    expect(pedido.productos[1].subtotal).toBe(5599);
    expect(pedido.productos[1].ajuste_porcentaje).toBeNull();
  });

  it('no aplica envio gratis por peso para pickup', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        'ITEM-PICKUP-10KG',
        '100',
        'PES',
        '1',
        null,
        'Producto 1kg',
      ),
    );

    const dto = dtoBase({
      tipo_envio: 'pickup',
      costo_envio: 250,
      total: 1250,
      productos: [
        {
          nombre: 'ITEM-PICKUP-10KG',
          cantidad: 10,
          precio_unitario: 100,
          subtotal: 1000,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.costo_envio).toBe(250);
    expect(pedido.total).toBe(1250);
    expect(service.generarIntencionDePago).toHaveBeenCalledWith(
      expect.objectContaining({
        costo_envio: 250,
        total: 1250,
      }),
    );
  });

  it('redondea el descuento de cupon normal al peso', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-2B', '101'));
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 10,
    });

    const dto = dtoBase({
      codigo_cupon: 'CUPON10',
      descuento_cupon: 10,
      total: 91,
      productos: [
        {
          nombre: 'ITEM-2B',
          cantidad: 1,
          precio_unitario: 91,
          subtotal: 101,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.descuento_cupon).toBe(10);
    expect(pedido.total).toBe(91);
  });

  it('usa porcentaje de transferencia para pedidos transfer', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-3', '100'));
    cuponService.resolverPorcentajePorModalidad.mockResolvedValue({
      porcentajeAplicado: 5,
    });
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({
      tipo: 'FX',
      comprobante: '0001',
    });

    const dto = dtoBase({
      metodo_pago: 'transfer',
      codigo_cupon: 'TRANSFER5',
      descuento_cupon: 5,
      total: 95,
      productos: [
        {
          nombre: 'ITEM-3',
          cantidad: 1,
          precio_unitario: 95,
          subtotal: 100,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(cuponService.resolverPorcentajePorModalidad).toHaveBeenCalledWith(
      'TRANSFER5',
      'CUENTA',
    );
    expect(pedido.total).toBe(95);
  });

  it('calcula el subtotal neto como el frontend desde subtotal bruto y descuento', async () => {
    stkItemRepo.findOne.mockResolvedValue(
      itemConPrecio(
        '3N-PLA-1KG-AMAR',
        '21764',
        'PES',
        '1',
        'FILAMENTOS',
        'Filamento PLA 1kg amarillo',
      ),
    );

    const dto = dtoBase({
      metodo_pago: 'transfer',
      total: 90321,
      productos: [
        {
          nombre: '3N-PLA-1KG-AMAR',
          cantidad: 5,
          precio_unitario: 18064,
          subtotal: 108820,
          ajuste_porcentaje: 17,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(18064);
    expect(pedido.productos[0].subtotal).toBe(90321);
    expect(pedido.total).toBe(90321);
  });

  it('combina colores de la misma marca elegible para calcular el descuento por cantidad en transferencias', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'G3-PLA1-1KG-NEGR',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg negro',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'G3-PLA2-1KG-AMFL',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg amarillo fluor',
        ),
      );

    const dto = dtoBase({
      metodo_pago: 'transfer',
      total: undefined,
      productos: [
        {
          nombre: 'G3-PLA1-1KG-NEGR',
          cantidad: 3,
        },
        {
          nombre: 'G3-PLA2-1KG-AMFL',
          cantidad: 2,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(83);
    expect(pedido.productos[0].subtotal).toBe(249);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(17);
    expect(pedido.productos[1].precio_unitario).toBe(83);
    expect(pedido.productos[1].subtotal).toBe(166);
    expect(pedido.productos[1].ajuste_porcentaje).toBe(17);
    expect(pedido.total).toBe(415);
  });

  it('combina marcas distintas dentro de la lista de descuento diferencial en transferencias', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'G3-PLA1-1KG-NEGR',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg negro',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'HB-PLA-1KG-BLAN',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg blanco',
        ),
      );

    const dto = dtoBase({
      metodo_pago: 'transfer',
      total: undefined,
      productos: [
        {
          nombre: 'G3-PLA1-1KG-NEGR',
          cantidad: 4,
        },
        {
          nombre: 'HB-PLA-1KG-BLAN',
          cantidad: 1,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(83);
    expect(pedido.productos[0].subtotal).toBe(332);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(17);
    expect(pedido.productos[1].precio_unitario).toBe(83);
    expect(pedido.productos[1].subtotal).toBe(83);
    expect(pedido.productos[1].ajuste_porcentaje).toBe(17);
    expect(pedido.total).toBe(415);
  });

  it('no suma productos de peso distinto al grupo diferencial de 1kg', async () => {
    stkItemRepo.findOne
      .mockResolvedValueOnce(
        itemConPrecio(
          'G3-PLA1-1KG-NEGR',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 1kg negro',
        ),
      )
      .mockResolvedValueOnce(
        itemConPrecio(
          'G3-PLA1-500G-BLAN',
          '100',
          'PES',
          '1',
          'FILAMENTOS',
          'Filamento PLA 500g blanco',
        ),
      );
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({
      tipo: 'FX',
      comprobante: '0004',
    });

    const dto = dtoBase({
      metodo_pago: 'transfer',
      total: undefined,
      productos: [
        {
          nombre: 'G3-PLA1-1KG-NEGR',
          cantidad: 4,
        },
        {
          nombre: 'G3-PLA1-500G-BLAN',
          cantidad: 1,
        },
      ],
    });

    const { pedido } = await service.crear(dto);

    expect(pedido.productos[0].precio_unitario).toBe(85);
    expect(pedido.productos[0].subtotal).toBe(340);
    expect(pedido.productos[0].ajuste_porcentaje).toBe(15);
    expect(pedido.productos[1].precio_unitario).toBe(85);
    expect(pedido.productos[1].subtotal).toBe(85);
    expect(pedido.productos[1].ajuste_porcentaje).toBe(15);
    expect(pedido.total).toBe(425);
  });

  it('rechaza diferencias y no reserva stock', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-4', '100'));

    const dto = dtoBase({
      total: 90,
      productos: [
        {
          nombre: 'ITEM-4',
          cantidad: 1,
          precio_unitario: 90,
          subtotal: 90,
        },
      ],
    });

    const crearPedido = service.crear(dto);

    await expect(crearPedido).rejects.toThrow(BadRequestException);
    await expect(crearPedido).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'ERR_ORDER_TOTAL_MISMATCH',
        expected: expect.objectContaining({ total: 100 }),
        productos: [
          expect.objectContaining({
            nombre: 'ITEM-4',
            expected: {
              precio_unitario: 100,
              subtotal: 100,
            },
          }),
        ],
      }),
    });
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'ERR_ORDER_TOTAL_MISMATCH',
        expected: expect.objectContaining({ total: 100 }),
        received: expect.objectContaining({ total: 90 }),
        productos: [
          expect.objectContaining({
            nombre: 'ITEM-4',
            expected: expect.objectContaining({
              precio_unitario: 100,
              subtotal: 100,
            }),
            received: expect.objectContaining({
              precio_unitario: 90,
              subtotal: 90,
            }),
          }),
        ],
      }),
      'Los importes recibidos no coinciden con el calculo del servidor.',
    );
    expect(mailerService.enviarCorreo).toHaveBeenCalledWith(
      'virtual.hache@gmail.com',
      'Alerta WeTech: importes no coinciden',
      expect.stringContaining('ERR_ORDER_TOTAL_MISMATCH'),
    );
    expect(mailerService.enviarCorreo).toHaveBeenCalledWith(
      'virtual.hache@gmail.com',
      'Alerta WeTech: importes no coinciden',
      expect.stringContaining('&quot;total&quot;: 90'),
    );
    expect(stockService.reservarStock).not.toHaveBeenCalled();
  });

  it.each([['DEBIT', 'debito'], ['CREDIT', 'credito']])(
    'guarda un pago WG %s verificado sin ejecutar operaciones NG',
    async (cardType, tarjeta) => {
      const pedido = {
        id: 890, erp_camino: 'WG', external_id: 'test-wg-nave',
        estado: 'PENDIENTE', metodo_pago: 'online',
      };
      createRepo.findOne.mockResolvedValueOnce(pedido);
      jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token');
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true, headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ payment: {
          id: 'pago-789', external_payment_id: pedido.external_id,
          status: { name: 'APPROVED' },
          payment_method: { type: 'card_payment', card_type: cardType },
          transactions: [{ auth_data: { operation_id: 'op-789' }, amount: { currency: 'ARS', value: '100.01' } }],
        } }),
      } as Response);
      try {
        await expect(service.procesarNotificacionDeNave({
          external_payment_id: pedido.external_id, payment_check_url: 'https://api.ranty.io/payment',
        })).resolves.toMatchObject({ estado: 'PENDIENTE' });
        expect(wgOutbox.registrarPago).toHaveBeenCalledWith(pedido.id, {
          medio: 'NAVE', referencia: 'pago-789', operacion: 'op-789',
          importeCentavos: 10001, moneda: 'ARS', importeOriginal: '100.01', tarjeta, identidadVerificada: true,
        });
        expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
        expect(vtaComprobanteService.crearDesdePedido).not.toHaveBeenCalled();
        expect(cobrosService.cobrarFactura).not.toHaveBeenCalled();
        expect(createRepo.save).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    },
  );

  it('conserva el orden confirmar-comprobante-cobro en NAVE aprobado y solo consulta NAVE', async () => {
    const pedido = {
      id: 891, erp_camino: 'NG', external_id: 'nave-aprobado', estado: 'PENDIENTE',
      metodo_pago: 'online', stock_reserva_id: 'reserva',
      productos: [{ nombre: 'SKU', cantidad: 3, deposito_reserva: 'LOCAL' }],
    };
    createRepo.findOne.mockResolvedValueOnce(pedido);
    jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token');
    jest.spyOn(service as any, 'notificarSecretaria').mockResolvedValue(undefined);
    vtaComprobanteService.crearDesdePedido.mockResolvedValueOnce({
      tipo: 'FX', comprobante: 'X 00001 00000001',
    });
    const url = 'https://api.ranty.io/payment';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        status: { name: 'APPROVED' },
        payment_method: { type: 'card_payment', card_type: 'CREDIT' },
      }),
    } as Response);
    try {
      await expect(service.procesarNotificacionDeNave({
        payment_check_url: url, external_payment_id: pedido.external_id,
      })).resolves.toEqual({
        message: 'Pedido nave-aprobado procesado correctamente', estado: 'APROBADO',
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(url, expect.any(Object));
      expect(stockService.confirmarStockLote).toHaveBeenCalledWith(
        [{ item: 'SKU', cantidad: 3, deposito: 'LOCAL' }], 'reserva',
      );
      expect(cobrosService.cobrarFactura).toHaveBeenCalledWith(
        'FX', 'X 00001 00000001',
        { modalidad: 'TARJETA', medioId: 'CREDITO NAVE', leyenda: null, puntoVenta: '00001' },
      );
      expect(stockService.confirmarStockLote.mock.invocationCallOrder[0])
        .toBeLessThan(vtaComprobanteService.crearDesdePedido.mock.invocationCallOrder[0]);
      expect(vtaComprobanteService.crearDesdePedido.mock.invocationCallOrder[0])
        .toBeLessThan(cobrosService.cobrarFactura.mock.invocationCallOrder[0]);
      expect(stockService.reservarStockLote).not.toHaveBeenCalled();
      expect(stockService.restaurarStockConfirmadoLote).not.toHaveBeenCalled();
      expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('restaura el stock confirmado si falla la generacion del comprobante', async () => {
    const pedido = {
      id: 892,
      erp_camino: 'NG',
      external_id: 'pedido-webhook',
      estado: 'PENDIENTE',
      metodo_pago: 'online',
      productos: [{ nombre: 'ITEM-1', cantidad: 1 }],
    };
    createRepo.findOne.mockResolvedValue(pedido);
    jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token');
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        status: { name: 'APPROVED' },
        payment_method: { type: 'card_payment', card_type: 'CREDIT' },
      }),
    } as Response);
    vtaComprobanteService.crearDesdePedido.mockRejectedValueOnce(
      new Error('fallo de comprobante'),
    );

    await expect(
      service.procesarNotificacionDeNave({
        payment_check_url: 'https://api.ranty.io/payment',
        external_payment_id: pedido.external_id,
      }),
    ).rejects.toThrow('fallo de comprobante');

    expect(stockService.confirmarStockLote).toHaveBeenCalledWith(
      [{ item: 'ITEM-1', cantidad: 1, deposito: undefined }],
      undefined,
    );
    expect(stockService.restaurarStockConfirmadoLote).toHaveBeenCalledWith(
      [{ item: 'ITEM-1', cantidad: 1, depositoReserva: 'DEPOSITO' }],
      undefined,
    );
    fetchSpy.mockRestore();
  });

  it('no libera dos veces un pedido ya cancelado ante webhooks repetidos', async () => {
    const pedido = {
      id: 893,
      erp_camino: 'NG',
      external_id: 'pedido-cancelado',
      estado: 'CANCELADO',
      metodo_pago: 'online',
      productos: [
        { nombre: 'ITEM-1', cantidad: 1, deposito_reserva: 'DEPOSITO' },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);
    jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token');
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ status: { name: 'REJECTED' } }),
    } as Response);

    await expect(
      service.procesarNotificacionDeNave({
        payment_check_url: 'https://api.ranty.io/payment',
        external_payment_id: pedido.external_id,
      }),
    ).resolves.toMatchObject({ estado: 'CANCELADO' });

    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it.each(['REJECTED', 'CANCELLED', 'REFUNDED'])('guarda la causa de cancelacion de Nave %s', async (estado) => {
    createRepo.findOne.mockResolvedValueOnce({
      id: 930, erp_camino: 'NG', external_id: 'nave-cancelado', estado: 'PENDIENTE', metodo_pago: 'online',
      productos: [{ nombre: 'ITEM-1', cantidad: 1, deposito_reserva: 'DEPOSITO' }],
    });
    jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token');
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ status: { name: estado } }),
    } as Response);
    try {
      await service.procesarNotificacionDeNave({
        payment_check_url: 'https://api.ranty.io/payment', external_payment_id: 'nave-cancelado',
      });
      expect(createRepo.save).toHaveBeenCalledWith(expect.objectContaining({
        estado: 'CANCELADO', motivo_cancelacion: `Pago ${estado.toLowerCase()}`,
      }));
    } finally { fetchSpy.mockRestore(); }
  });

  it.each(['online', 'transfer'] as const)('guarda la causa cuando falla la creacion de un pedido %s', async (metodo) => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-ONLINE', '10'));
    if (metodo === 'online') {
      (service.generarIntencionDePago as jest.Mock).mockRejectedValueOnce(new Error('fallo creacion'));
    } else {
      vtaComprobanteService.crearDesdePedido.mockRejectedValueOnce(new Error('fallo creacion'));
    }
    await expect(service.crear(dtoBase({
      metodo_pago: metodo, total: 10,
      productos: [{ nombre: 'ITEM-ONLINE', cantidad: 1, precio_unitario: 10, subtotal: 10 }],
    }))).rejects.toThrow('fallo creacion');
    expect(createRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      estado: 'CANCELADO', motivo_cancelacion: metodo === 'online'
        ? 'Fallo al generar la intencion de pago' : 'Fallo al generar el comprobante',
    }));
  });

  it('rechaza una URL de verificacion ajena antes de obtener el token', async () => {
    const tokenSpy = jest.spyOn(service, 'obtenerTokenDeNave');

    await expect(
      service.procesarNotificacionDeNave({
        payment_check_url: 'https://example.com/robar-token',
        external_payment_id: 'pedido-webhook',
      }),
    ).rejects.toThrow(BadRequestException);

    expect(tokenSpy).not.toHaveBeenCalled();
  });

  it('crea una transferencia reservando stock', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-TRANSFER', '10'));
    vtaComprobanteService.crearDesdePedido.mockResolvedValue({
      tipo: 'FX',
      comprobante: 'X 00001 00000001',
    });

    const { pedido } = await service.crear(
      dtoBase({
        metodo_pago: 'transfer',
        total: 10,
        productos: [
          {
            nombre: 'ITEM-TRANSFER',
            cantidad: 1,
            precio_unitario: 10,
            subtotal: 10,
          },
        ],
      }),
    );

    expect(stockService.reservarStockLote).toHaveBeenCalledWith(
      [{ item: 'ITEM-TRANSFER', cantidad: 1 }],
      { externalId: 'pedidotestid' },
    );
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(pedido.productos[0].deposito_reserva).toBe('DEPOSITO');
  });

  it('mantiene la reserva de stock al crear un pedido online', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-ONLINE', '10'));

    await service.crear(
      dtoBase({
        metodo_pago: 'online',
        total: 10,
        productos: [
          {
            nombre: 'ITEM-ONLINE',
            cantidad: 1,
            precio_unitario: 10,
            subtotal: 10,
          },
        ],
      }),
    );

    expect(stockService.reservarStockLote).toHaveBeenCalledWith(
      [{ item: 'ITEM-ONLINE', cantidad: 1 }],
      { externalId: 'pedidotestid' },
    );
  });

  it('libera todo el lote si falla el guardado del pedido', async () => {
    stkItemRepo.findOne.mockResolvedValue(itemConPrecio('ITEM-ONLINE', '10'));
    createRepo.save.mockRejectedValueOnce(new Error('fallo guardando pedido'));

    await expect(
      service.crear(
        dtoBase({
          metodo_pago: 'online',
          total: 10,
          productos: [
            {
              nombre: 'ITEM-ONLINE',
              cantidad: 1,
              precio_unitario: 10,
              subtotal: 10,
            },
          ],
        }),
      ),
    ).rejects.toThrow('fallo guardando pedido');

    expect(stockService.liberarStockLote).toHaveBeenCalledWith(
      [{ item: 'ITEM-ONLINE', cantidad: 1, deposito: 'DEPOSITO' }],
      'reserva-test',
      'Fallo al guardar el pedido',
    );
  });

  it('aprueba manualmente modificando solo la cabecera del pedido', async () => {
    const pedido = {
      id: 899,
      erp_camino: 'NG',
      external_id: 'pedido-manual',
      estado: 'PENDIENTE',
      metodo_pago: 'transfer',
    };
    createRepo.findOne.mockResolvedValue(pedido);

    const resultado = await service.aprobarManual(pedido.external_id);

    expect(createRepo.findOne).toHaveBeenCalledWith({
      where: { external_id: pedido.external_id },
      lock: { mode: 'pessimistic_write' },
    });
    expect(createRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        estado: 'APROBADO_MANUAL',
        aprobado: expect.any(Date),
      }),
    );
    expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(resultado).toMatchObject({
      pedido: { estado: 'APROBADO_MANUAL' },
      yaAprobado: false,
    });
  });

  it('no vuelve a modificar un pedido ya aprobado manualmente', async () => {
    const pedido = {
      id: 898,
      erp_camino: 'NG',
      external_id: 'pedido-ya-manual',
      estado: 'APROBADO_MANUAL',
      aprobado: new Date('2026-09-01T12:00:00Z'),
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(service.aprobarManual(pedido.external_id)).resolves.toEqual({
      pedido,
      yaAprobado: true,
    });

    expect(createRepo.save).not.toHaveBeenCalled();
    expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
  });

  it('rechaza la aprobacion manual de un pedido con estado final', async () => {
    const pedido = {
      id: 897,
      erp_camino: 'NG',
      external_id: 'pedido-aprobado-normal',
      estado: 'APROBADO',
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(service.aprobarManual(pedido.external_id)).rejects.toThrow(
      'no puede aprobarse manualmente',
    );

    expect(createRepo.save).not.toHaveBeenCalled();
    expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
  });

  it('cancela manualmente modificando solo el estado del pedido', async () => {
    const aprobado = new Date('2026-09-01T12:00:00Z');
    const pedido = {
      id: 896,
      erp_camino: 'NG',
      external_id: 'pedido-cancelacion-manual',
      estado: 'APROBADO_MANUAL',
      aprobado,
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00000010',
    };
    createRepo.findOne.mockResolvedValue(pedido);

    const resultado = await service.cancelarManual(pedido.external_id);

    expect(createRepo.findOne).toHaveBeenCalledWith({
      where: { external_id: pedido.external_id },
      lock: { mode: 'pessimistic_write' },
    });
    expect(createRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        estado: 'CANCELADO_MANUAL',
        aprobado,
        comprobante_tipo: 'FX',
        comprobante_numero: 'X 00001 00000010',
      }),
    );
    expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(
      vtaComprobanteService.eliminarComprobantePorPedido,
    ).not.toHaveBeenCalled();
    expect(resultado).toMatchObject({
      pedido: { estado: 'CANCELADO_MANUAL' },
      yaCancelado: false,
    });
  });

  it('no vuelve a modificar un pedido ya cancelado manualmente', async () => {
    const pedido = {
      id: 895,
      erp_camino: 'NG',
      external_id: 'pedido-ya-cancelado-manual',
      estado: 'CANCELADO_MANUAL',
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(service.cancelarManual(pedido.external_id)).resolves.toEqual({
      pedido,
      yaCancelado: true,
    });

    expect(createRepo.save).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(
      vtaComprobanteService.eliminarComprobantePorPedido,
    ).not.toHaveBeenCalled();
  });

  it('no reclasifica como manual un pedido cancelado por el flujo normal', async () => {
    const pedido = {
      id: 894,
      erp_camino: 'NG',
      external_id: 'pedido-cancelado-normal',
      estado: 'CANCELADO',
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(service.cancelarManual(pedido.external_id)).rejects.toThrow(
      'ya fue cancelado por el flujo normal',
    );

    expect(createRepo.save).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(
      vtaComprobanteService.eliminarComprobantePorPedido,
    ).not.toHaveBeenCalled();
  });

  it('marca COMPROBANTE_ELIMINADO liberando solo el comprometido y sin tocar el comprobante', async () => {
    const pedido = {
      id: 950,
      erp_camino: 'NG',
      external_id: 'pedido-comprobante-borrado',
      estado: 'REQUIERE_ATENCION',
      metodo_pago: 'transfer',
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00026010',
      stock_reserva_id: 'reserva-950',
      productos: [
        { nombre: 'ITEM-1', cantidad: 2, deposito_reserva: 'DEPOSITO' },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    const resultado = await service.marcarComprobanteEliminado(
      pedido.external_id,
    );

    expect(createRepo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(stockService.liberarStockLote).toHaveBeenCalledWith(
      [{ item: 'ITEM-1', cantidad: 2, deposito: 'DEPOSITO' }],
      'reserva-950',
      'Comprobante FX X 00001 00026010 eliminado en el sistema de gestion',
    );
    expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
    expect(
      vtaComprobanteService.eliminarComprobantePorPedido,
    ).not.toHaveBeenCalled();
    expect(resultado.estado).toBe('COMPROBANTE_ELIMINADO');
    expect(resultado.motivo_cancelacion).toBe(
      'Comprobante FX X 00001 00026010 eliminado en el sistema de gestion',
    );
  });

  it('no vuelve a liberar un pedido ya marcado COMPROBANTE_ELIMINADO', async () => {
    createRepo.findOne.mockResolvedValue({
      erp_camino: 'NG',
      external_id: 'pedido-ya-marcado',
      estado: 'COMPROBANTE_ELIMINADO',
      metodo_pago: 'transfer',
      productos: [{ nombre: 'ITEM-1', cantidad: 1 }],
    });

    await service.marcarComprobanteEliminado('pedido-ya-marcado');

    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(createRepo.save).not.toHaveBeenCalled();
  });

  it.each([
    ['online pendiente', 'online', 'PENDIENTE'],
    ['transferencia aprobada', 'transfer', 'APROBADO'],
  ])(
    'no marca COMPROBANTE_ELIMINADO un pedido %s',
    async (_, metodo_pago, estado) => {
      createRepo.findOne.mockResolvedValue({
        erp_camino: 'NG',
        external_id: 'pedido-no-admitido',
        estado,
        metodo_pago,
        productos: [{ nombre: 'ITEM-1', cantidad: 1 }],
      });

      await expect(
        service.marcarComprobanteEliminado('pedido-no-admitido'),
      ).rejects.toThrow('no admite marcar el comprobante como eliminado');

      expect(stockService.liberarStockLote).not.toHaveBeenCalled();
      expect(createRepo.save).not.toHaveBeenCalled();
    },
  );

  it('aprueba una transferencia liberando solo el compromiso', async () => {
    const pedido = {
      id: 900,
      erp_camino: 'NG',
      external_id: 'pedido-transferencia',
      estado: 'PENDIENTE',
      metodo_pago: 'transfer',
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00000001',
      codigo_cupon: null,
      delivery_method: 'pickup',
      productos: [
        { nombre: 'ITEM-1', cantidad: 1, deposito_reserva: 'DEPOSITO' },
        { nombre: 'ITEM-2', cantidad: 2, deposito_reserva: 'DEPOSITO' },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    const resultado = await service.aprobarTransferencia(pedido.external_id);

    expect(createRepo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(cobrosService.tieneCobroFacturaDelPedido).toHaveBeenCalledWith(
      'FX',
      'X 00001 00000001',
      pedido,
    );
    expect(stockService.confirmarStockLote).toHaveBeenCalledTimes(1);
    expect(stockService.reservarStockLote).not.toHaveBeenCalled();
    expect(stockService.restaurarStockConfirmadoLote).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(createRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ estado: 'APROBADO', aprobado: expect.any(Date) }),
    );
    expect(resultado.pedido.estado).toBe('APROBADO');
  });

  it('no toca stock si el cobro no pertenece al pedido', async () => {
    const pedido = {
      id: 901,
      erp_camino: 'NG',
      external_id: 'pedido-cobro-invalido',
      estado: 'PENDIENTE',
      metodo_pago: 'transfer',
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00000002',
      productos: [{ nombre: 'ITEM-1', cantidad: 1 }],
    };
    createRepo.findOne.mockResolvedValue(pedido);
    cobrosService.tieneCobroFacturaDelPedido.mockResolvedValueOnce(false);

    await expect(
      service.aprobarTransferencia(pedido.external_id),
    ).rejects.toThrow('no tiene un cobro valido asociado');

    expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(createRepo.save).not.toHaveBeenCalled();
  });

  it('repone el compromiso si falla el guardado de la aprobacion de transferencia', async () => {
    const pedido = {
      id: 902,
      erp_camino: 'NG',
      external_id: 'pedido-save-fallido',
      estado: 'PENDIENTE',
      metodo_pago: 'transfer',
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00000003',
      productos: [
        { nombre: 'ITEM-1', cantidad: 1, deposito_reserva: 'DEPOSITO' },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);
    createRepo.save.mockRejectedValueOnce(new Error('fallo guardando pedido'));

    await expect(
      service.aprobarTransferencia(pedido.external_id),
    ).rejects.toThrow('fallo guardando pedido');

    expect(stockService.confirmarStockLote).toHaveBeenCalledTimes(1);
    expect(stockService.restaurarStockConfirmadoLote).toHaveBeenCalledTimes(1);
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
  });

  it.each([false, true])('compensa solo movimientos nuevos si falla el commit de aprobacion (yaConfirmada=%s)', async (yaConfirmada) => {
    const pedido = {
      id: 906, erp_camino: 'NG', external_id: 'pedido-commit-fallido', estado: 'PENDIENTE',
      metodo_pago: 'transfer', comprobante_tipo: 'FX', comprobante_numero: 'X 1',
      productos: [{ nombre: 'ITEM-1', cantidad: 1, deposito_reserva: 'GARAGE' }],
    };
    createRepo.findOne.mockResolvedValue(pedido);
    stockService.confirmarStockLote.mockResolvedValueOnce([
      { item: 'ITEM-1', cantidad: 1, depositoReserva: 'GARAGE', yaConfirmada } as any,
    ]);
    createRepo.manager.transaction.mockImplementationOnce(async (callback) => {
      await callback({ getRepository: () => createRepo });
      throw new Error('fallo commit');
    });
    await expect(service.aprobarTransferencia(pedido.external_id)).rejects.toThrow('fallo commit');
    expect(stockService.restaurarStockConfirmadoLote).toHaveBeenCalledTimes(yaConfirmada ? 0 : 1);
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
  });

  it('confirma el compromiso al aprobar una transferencia historica', async () => {
    const pedido = {
      id: 905,
      erp_camino: 'NG',
      external_id: 'pedido-error-stock',
      estado: 'ERROR_STOCK',
      metodo_pago: 'transfer',
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00000006',
      productos: [
        { nombre: 'ITEM-SIN-STOCK', cantidad: 2, deposito_reserva: 'GARAGE' },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(
      service.aprobarTransferencia(pedido.external_id),
    ).resolves.toMatchObject({
      pedido: expect.objectContaining({ estado: 'APROBADO' }),
    });

    expect(createRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ estado: 'APROBADO' }),
    );
    expect(stockService.confirmarStockLote).toHaveBeenCalledTimes(1);
    expect(stockService.restaurarStockConfirmadoLote).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
  });

  it('no usa stock ni comprobantes de NG para cancelar un pedido marcado WG', async () => {
    createRepo.findOne.mockResolvedValue({
      erp_camino: 'WG',
      external_id: 'pedido-wg',
      estado: 'PENDIENTE',
      productos: [{ nombre: 'ITEM-1', cantidad: 1 }],
    });

    await expect(service.cancelarPedidoPendiente('pedido-wg')).rejects.toThrow(
      'Camino ERP no disponible',
    );
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(vtaComprobanteService.eliminarComprobantePorPedido).not.toHaveBeenCalled();
    expect(createRepo.save).not.toHaveBeenCalled();
  });

  it('permite cancelar un pedido marcado con ERROR_STOCK', async () => {
    const pedido = {
      id: 906,
      erp_camino: 'NG',
      external_id: 'pedido-error-stock-cancelable',
      estado: 'ERROR_STOCK',
      metodo_pago: 'online',
      productos: [
        { nombre: 'ITEM-1', cantidad: 1, deposito_reserva: 'DEPOSITO' },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(
      service.cancelarPedidoPendiente(pedido.external_id),
    ).resolves.toMatchObject({ estado: 'CANCELADO', motivo_cancelacion: 'Pedido cancelado por administracion' });

    expect(stockService.liberarStockLote).toHaveBeenCalledWith(
      [{ item: 'ITEM-1', cantidad: 1, deposito: 'DEPOSITO' }],
      undefined,
      'Pedido cancelado por administracion',
    );
  });

  it('guarda el motivo normalizado y lo escapa en el correo de cancelacion', async () => {
    const pedido = {
      id: 920, erp_camino: 'NG', external_id: 'motivo-personalizado', estado: 'PENDIENTE',
      cliente_mail: 'cliente@test.com', cliente_nombre: 'Cliente', total: 100,
      productos: [{ nombre: 'ITEM-1', cantidad: 1, precio_unitario: 100, subtotal: 100 }],
    };
    createRepo.findOne.mockResolvedValueOnce(pedido);
    const cancelado = await service.cancelarPedidoPendiente(pedido.external_id, '  <Sin stock> & reposicion  ');
    expect(cancelado.motivo_cancelacion).toBe('<Sin stock> & reposicion');
    expect(mailerService.enviarCorreo).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), expect.stringContaining('&lt;Sin stock&gt; &amp; reposicion'),
    );
  });

  it.each(['', '   '])('usa el motivo predeterminado ante un texto vacio: %p', async (motivo) => {
    createRepo.findOne.mockResolvedValueOnce({ erp_camino: 'NG', external_id: 'cancelar', estado: 'PENDIENTE', productos: [] });
    const pedido = await service.cancelarPedidoPendiente('cancelar', motivo);
    expect(pedido.motivo_cancelacion).toBe('Pedido cancelado por administracion');
  });

  it('guarda causas personalizadas en cancelacion manual y rechazo de transferencia', async () => {
    createRepo.findOne.mockResolvedValueOnce({ erp_camino: 'NG', external_id: 'manual', estado: 'PENDIENTE' });
    const manual = await service.cancelarManual('manual', '  Solicitud del cliente  ');
    expect(manual.pedido.motivo_cancelacion).toBe('Solicitud del cliente');
    const transferencia = { erp_camino: 'NG', external_id: 'transfer', estado: 'PENDIENTE', metodo_pago: 'transfer', productos: [] };
    createRepo.findOne.mockResolvedValue(transferencia);
    const rechazo = await service.rechazarTransferencia('transfer', 'Transferencia no recibida');
    expect(rechazo.motivo_cancelacion).toBe('Transferencia no recibida');
  });

  it('cancela sin borrar otro comprobante cuando el numero fue reutilizado', async () => {
    const pedido = {
      id: 908,
      erp_camino: 'NG',
      external_id: 'pedido-numero-reutilizado',
      cliente_cuit: '30708834412',
      total: 19999,
      estado: 'PENDIENTE',
      metodo_pago: 'online',
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00023765',
      productos: [
        { nombre: 'ITEM-1', cantidad: 1, deposito_reserva: 'DEPOSITO' },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);
    vtaComprobanteService.eliminarComprobantePorPedido.mockResolvedValueOnce({
      eliminado: false,
    });

    await expect(
      service.cancelarPedidoPendiente(pedido.external_id),
    ).resolves.toMatchObject({
      estado: 'CANCELADO',
      comprobante_tipo: null,
      comprobante_numero: null,
    });

    expect(
      vtaComprobanteService.eliminarComprobantePorPedido,
    ).toHaveBeenCalledWith('FX', 'X 00001 00023765', pedido);
    expect(stockService.liberarStockLote).toHaveBeenCalledTimes(1);
    expect(createRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ estado: 'CANCELADO' }),
    );
  });

  it('cancela una transferencia reponiendo existencia y quitando la reserva', async () => {
    const pedido = {
      id: 909,
      erp_camino: 'NG',
      external_id: 'pedido-transfer-cancelable',
      estado: 'PENDIENTE',
      metodo_pago: 'transfer',
      productos: [
        { nombre: 'ITEM-1', cantidad: 1, deposito_reserva: 'DEPOSITO' },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(
      service.cancelarPedidoPendiente(pedido.external_id),
    ).resolves.toMatchObject({ estado: 'CANCELADO' });

    expect(stockService.liberarStockLote).toHaveBeenCalledWith(
      [{ item: 'ITEM-1', cantidad: 1, deposito: 'DEPOSITO' }],
      undefined,
      'Pedido cancelado por administracion',
    );
  });

  it('envia a delivery un pedido shipping marcado con ERROR_STOCK', async () => {
    const pedido = {
      id: 907,
      erp_camino: 'NG',
      external_id: 'pedido-error-stock-delivery',
      estado: 'ERROR_STOCK',
      delivery_method: 'shipping',
      cliente_nombre: 'Cliente Delivery',
      cliente_cuit: '20123456789',
      cliente_ubicacion: 'Calle 123, Mendoza',
      cliente_direccion: 'Calle 123',
      telefono: '2611234567',
      costo_envio: 1000,
      total: 5000,
      productos: [
        {
          nombre: 'ITEM-1',
          cantidad: 1,
          precio_unitario: 4000,
          subtotal: 4000,
        },
      ],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(
      service.notificarDeliveryPedidoErrorStock(pedido.external_id),
    ).resolves.toBe(pedido);

    expect(whatsappService.formatearMensajeParaDelivery).toHaveBeenCalledWith(
      pedido,
    );
    expect(telegramService.enviarMensajeDelivery).toHaveBeenCalledWith('msg');
    expect(telegramService.enviarMensajeDeliveryGeneral).not.toHaveBeenCalled();
  });

  it('envia al chat general un pedido de delivery config con ERROR_STOCK', async () => {
    const pedido = {
      id: 909,
      erp_camino: 'NG',
      external_id: 'pedido-error-stock-delivery-general',
      estado: 'ERROR_STOCK',
      delivery_method: 'shipping',
      delivery_config_id: 7,
      cliente_nombre: 'Cliente Delivery General',
      cliente_cuit: '20123456789',
      cliente_ubicacion: 'Ruta 1, Mendoza',
      telefono: '2611234567',
      costo_envio: 5000,
      total: 9000,
      productos: [],
    };
    createRepo.findOne.mockResolvedValue(pedido);
    deliveryConfigService.findOne.mockResolvedValue({
      id: 7,
      telegram_chat_id: null,
    });

    await service.notificarDeliveryPedidoErrorStock(pedido.external_id);

    expect(telegramService.enviarMensajeDeliveryGeneral).toHaveBeenCalledWith(
      'msg',
      undefined,
    );
    expect(telegramService.enviarMensajeDelivery).not.toHaveBeenCalled();
  });

  it('envia un pedido al chat configurado en delivery config', async () => {
    const pedido = {
      erp_camino: 'NG',
      external_id: 'pedido-delivery-chat-propio',
      estado: 'ERROR_STOCK',
      delivery_method: 'shipping',
      delivery_config_id: 8,
      productos: [],
    };
    createRepo.findOne.mockResolvedValue(pedido);
    deliveryConfigService.findOne.mockResolvedValue({
      id: 8,
      telegram_chat_id: '-100888',
    });

    await service.notificarDeliveryPedidoErrorStock(pedido.external_id);

    expect(deliveryConfigService.findOne).toHaveBeenCalledWith(8);
    expect(telegramService.enviarMensajeDeliveryGeneral).toHaveBeenCalledWith(
      'msg',
      '-100888',
    );
  });

  it('no envia a delivery si el pedido no esta en ERROR_STOCK', async () => {
    const pedido = {
      id: 908,
      erp_camino: 'NG',
      external_id: 'pedido-pendiente-delivery',
      estado: 'PENDIENTE',
      delivery_method: 'shipping',
      productos: [],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(
      service.notificarDeliveryPedidoErrorStock(pedido.external_id),
    ).rejects.toThrow('no tiene error de stock');

    expect(telegramService.enviarMensajeDelivery).not.toHaveBeenCalled();
  });

  it('es idempotente cuando la transferencia ya esta aprobada', async () => {
    const pedido = {
      id: 903,
      erp_camino: 'NG',
      external_id: 'pedido-ya-aprobado',
      estado: 'APROBADO',
      metodo_pago: 'transfer',
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00000004',
      productos: [{ nombre: 'ITEM-1', cantidad: 1 }],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    await expect(
      service.aprobarTransferencia(pedido.external_id),
    ).resolves.toMatchObject({
      pedido,
      comprobante: {
        tipo: 'FX',
        comprobante: 'X 00001 00000004',
      },
    });

    expect(cobrosService.tieneCobroFacturaDelPedido).not.toHaveBeenCalled();
    expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
    expect(createRepo.save).not.toHaveBeenCalled();
  });

  it('rechaza una segunda aprobacion concurrente en la misma instancia', async () => {
    const pedido = {
      id: 904,
      erp_camino: 'NG',
      external_id: 'pedido-concurrente',
      estado: 'PENDIENTE',
      metodo_pago: 'transfer',
      comprobante_tipo: 'FX',
      comprobante_numero: 'X 00001 00000005',
      codigo_cupon: null,
      delivery_method: 'pickup',
      productos: [{ nombre: 'ITEM-1', cantidad: 1 }],
    };
    createRepo.findOne.mockResolvedValue(pedido);

    let resolverCobro: (value: boolean) => void = () => undefined;
    cobrosService.tieneCobroFacturaDelPedido.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolverCobro = resolve;
        }),
    );

    const primeraAprobacion = service.aprobarTransferencia(pedido.external_id);
    await Promise.resolve();

    await expect(
      service.aprobarTransferencia(pedido.external_id),
    ).rejects.toThrow('ya se esta aprobando en esta instancia');

    resolverCobro(true);
    await expect(primeraAprobacion).resolves.toMatchObject({
      pedido: expect.objectContaining({ estado: 'APROBADO' }),
    });
    expect(stockService.confirmarStockLote).toHaveBeenCalledTimes(1);
    expect(stockService.liberarStockLote).not.toHaveBeenCalled();
  });
  describe('D1 corte y pagos tard?os', () => {
    const originalEnv = { ...process.env };
    afterEach(() => { process.env = { ...originalEnv }; jest.restoreAllMocks(); });
    it('mantenimiento rechaza la compra antes de contacto, reserva o persistencia', async () => {
      process.env.TIENDA_MANTENIMIENTO = 'true';
      await expect(service.crear(dtoBase())).rejects.toMatchObject({ response: { code: 'ERR_TIENDA_MANTENIMIENTO' } });
      expect(stockService.reservarStockLote).not.toHaveBeenCalled();
      expect(createRepo.save).not.toHaveBeenCalled();
      expect(vtaClienteService.actualizarContactoCheckout).not.toHaveBeenCalled();
    });
    it.each([null, { id: 1, external_id: 'test-tarde', erp_camino: 'NG', estado: 'CANCELADO', metodo_pago: 'online' }])('conserva pago verificado sin operar ERP con pedido %j', async (pedido) => {
      process.env.ERP_SOLO_LECTURA = 'true';
      createRepo.findOne.mockResolvedValueOnce(pedido);
      jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token-falso');
      jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true,
        headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ payment: {
          id: 'pago-test', external_payment_id: 'test-tarde', status: { name: 'APPROVED' },
          amount: { currency: 'ARS', value: '100.01' }, payment_method: { type: 'card_payment', card_type: 'DEBIT' },
        } }),
      } as Response);
      await service.procesarNotificacionDeNave({ external_payment_id: 'test-tarde', payment_check_url: 'https://api.ranty.io/payment' });
      expect(wgOutbox.registrarPagoEnRevision).toHaveBeenCalledWith('test-tarde', expect.objectContaining({ referencia: 'pago-test', importeCentavos: 10001, identidadVerificada: true }));
      expect(wgOutbox.registrarPago).not.toHaveBeenCalled();
      expect(stockService.confirmarStockLote).not.toHaveBeenCalled();
      expect(vtaComprobanteService.crearDesdePedido).not.toHaveBeenCalled();
      expect(cobrosService.cobrarFactura).not.toHaveBeenCalled();
      expect(createRepo.save).not.toHaveBeenCalled();
    });
    it('no reconoce pago confirmado cuando falla verificaci?n HTTP', async () => {
      process.env.ERP_SOLO_LECTURA = 'true';
      createRepo.findOne.mockResolvedValueOnce(null);
      jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token-falso');
      jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false } as Response);
      await expect(service.procesarNotificacionDeNave({ external_payment_id: 'test-tarde', payment_check_url: 'https://api.ranty.io/payment' })).rejects.toThrow();
      expect(wgOutbox.registrarPagoEnRevision).not.toHaveBeenCalled();
    });

    it.each([{}, { payment: null }, { payment: {} }, { payment: { status: { name: 'UNKNOWN' } } }, { error: 'provider failure' }, { payment: { status: { name: 'APPROVED' }, error: 'provider failure' } }])('no ACK con JSON invalido %j', async raw => {
      process.env.ERP_SOLO_LECTURA = 'true'; createRepo.findOne.mockResolvedValueOnce(null);
      jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token-falso');
      jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => raw } as Response);
      await expect(service.procesarNotificacionDeNave({ external_payment_id: 'test-tarde', payment_check_url: 'https://api.ranty.io/payment' })).rejects.toMatchObject({ status: 502 });
      expect(wgOutbox.registrarPagoEnRevision).not.toHaveBeenCalled();
    });
    it.each(['red', 'json'])('no ACK ante error de %s ni expone el error original', async tipo => {
      process.env.ERP_SOLO_LECTURA = 'true'; createRepo.findOne.mockResolvedValueOnce(null);
      jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token-falso');
      const fallo = new Error('detalle-privado-proveedor');
      const fetchMock = jest.spyOn(global, 'fetch');
      if (tipo === 'red') fetchMock.mockRejectedValue(fallo);
      else fetchMock.mockResolvedValue(new Response('{', { headers: { 'content-type': 'application/json' } }));
      await expect(service.procesarNotificacionDeNave({ external_payment_id: 'test-tarde', payment_check_url: 'https://api.ranty.io/payment' })).rejects.toMatchObject({ status: 502, response: { code: 'ERR_NAVE_PAYMENT_CHECK_UNAVAILABLE' } });
      expect(wgOutbox.registrarPagoEnRevision).not.toHaveBeenCalled();
    });
    it.each(['PENDING', 'REJECTED', 'CANCELLED', 'REFUNDED'])('distingue %s sin acreditar ni guardar un pago aprobado', async name => {
      process.env.ERP_SOLO_LECTURA = 'true'; createRepo.findOne.mockResolvedValueOnce(null);
      jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token-falso');
      jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ payment: { status: { name } } }) } as Response);
      await expect(service.procesarNotificacionDeNave({ external_payment_id: 'test-tarde', payment_check_url: 'https://api.ranty.io/payment' })).resolves.toMatchObject({ estadoPago: name });
      expect(wgOutbox.registrarPagoEnRevision).not.toHaveBeenCalled(); expect(createRepo.save).not.toHaveBeenCalled();
    });
    it('no acusa recepci?n si falla la persistencia del pago', async () => {
      process.env.ERP_SOLO_LECTURA = 'true';
      createRepo.findOne.mockResolvedValueOnce(null);
      jest.spyOn(service, 'obtenerTokenDeNave').mockResolvedValue('token-falso');
      jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true,
        headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ payment: {
          id: 'pago-test', external_payment_id: 'test-tarde', status: { name: 'APPROVED' },
        } }),
      } as Response);
      wgOutbox.registrarPagoEnRevision.mockRejectedValueOnce(new Error('back no disponible'));
      await expect(service.procesarNotificacionDeNave({ external_payment_id: 'test-tarde', payment_check_url: 'https://api.ranty.io/payment' })).rejects.toThrow('back no disponible');
      expect(createRepo.save).not.toHaveBeenCalled();
    });
  });

});
