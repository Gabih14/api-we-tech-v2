import { CheckoutWgV3Service } from './checkout-wg-v3.service';

const product = (
  description = 'Producto. Peso neto: 5 kg',
  currency = 'PES',
  price = '100.0000',
) => ({
  fuente: 'WG',
  key: 'wg:1',
  nombre: 'Producto',
  grupo: 'REPUESTOS',
  subgrupo: null,
  grupoWeb: null,
  marca: null,
  material: null,
  lecturaWg: {
    observadoEn: new Date().toISOString(),
    venceEn: new Date(Date.now() + 30000).toISOString(),
    compraHabilitada: false,
    pendientes: [],
  },
  variantes: [
    {
      id: 'SKU-1',
      idPadre: null,
      descripcion: description,
      visible: true,
      stock: 20,
      disponibilidadConfirmada: true,
      comercialWg: {
        descripcion: description,
        visible: true,
        esPadre: false,
        discontinuado: false,
        disponibleWeb: 20,
        precios: {
          MINORISTA: {
            precio: price,
            moneda: currency,
            fiscal: { alicuota: { estado: 'valido', valor: '21.00' } },
          },
        },
      },
    },
  ],
});

const request = (quantity = 2) => ({
  version: 1 as const,
  productos: [{ sku: 'SKU-1', cantidad: quantity }],
  medio: 'online' as const,
  factura: 'A' as const,
  documento: { tipo: 'CUIT' as const, numero: '20123456789' },
  entrega: {
    modo: 'shipping' as const,
    revision: 3,
    pin: { latitud: '-32.9000000', longitud: '-68.8000000' },
    direccion: {
      calle: 'San Martin',
      numero: '100',
      sinNumero: false,
      localidad: 'Mendoza',
      departamento: 'Capital',
      provincia: 'Mendoza',
      pais: 'AR',
      codigoPostal: '5500',
    },
  },
});

describe('CheckoutWgV3Service', () => {
  const catalog = { esWg: jest.fn(() => true), leer: jest.fn() };
  const currencies = { findOne: jest.fn() };
  const maps = { getVerifiedDistanceToDestination: jest.fn() };
  const delivery = { cotizarEnvio: jest.fn() };
  const coupons = {
    validarUsoCupon: jest.fn(),
    resolverPorcentajePorModalidad: jest.fn(),
  };
  const attributes = { leerIdentidades: jest.fn() };
  let service: CheckoutWgV3Service;

  beforeEach(() => {
    jest.clearAllMocks();
    catalog.leer.mockResolvedValue([product()]);
    currencies.findOne.mockResolvedValue({
      id: 'DOL',
      cotizacion: '1000.0000',
    });
    maps.getVerifiedDistanceToDestination.mockResolvedValue({
      destinationResolved: 'San Martin 100, Mendoza',
      raw: { distance: { value: 10500 } },
    });
    delivery.cotizarEnvio.mockResolvedValue({
      moneda: 'PES',
      costoTotal: 1500,
      costoTotalExacto: '1500.00',
      itemId: 'ENV-20K-GM-DELIVERY',
    });
    service = new CheckoutWgV3Service(
      catalog as never,
      currencies as never,
      maps as never,
      delivery as never,
      coupons as never,
      attributes as never,
    );
  });

  it('cotiza IVA por producto, gratuidad desde 10kg y no envia ENV en items', async () => {
    const quote = await service.quote(request(), 'owner-1');
    expect(quote.totalCentavos).toBe('24200');
    expect(quote.envio).toEqual({
      tarifaBaseCentavos: '150000',
      bonificacionCentavos: '150000',
      costoCentavos: '0',
      costo: '0.00',
      gratuitoPorPeso: true,
    });
    expect(quote.entrega).toMatchObject({
      distanciaMetros: '10500',
      kilometrosTarifarios: 11,
      revision: 3,
    });
    expect(quote.contratoWg.items).toEqual([
      { item: 'SKU-1', cantidad: 2, precio: '121.00', ajuste: 0 },
    ]);
    expect(quote.contratoWg.items.some((line) => /^ENV/i.test(line.item))).toBe(
      false,
    );
    expect(quote.contratoWg.envio.costo).toBe('0.00');
    expect(quote.compraHabilitada).toBe(false);
  });

  it('usa bas_moneda para DOL y entrega precio convertido entero', async () => {
    const dollarProduct = product('Peso neto: 1 kg', 'DOL', '10.0100');
    dollarProduct.variantes[0].visible = false;
    catalog.leer.mockResolvedValue([dollarProduct]);
    const quote = await service.quote(
      { ...request(1), factura: 'X', entrega: { modo: 'pickup' } },
      'owner-1',
    );
    expect(currencies.findOne).toHaveBeenCalledWith('DOL');
    expect(quote.lineas[0]).toMatchObject({
      precioUnitarioPesos: '10010',
      cotizacionDolar: '1000.0000',
      subtotalCentavos: '1001000',
    });
  });

  it('cobra la tarifa normal si falta el peso y conserva su estado', async () => {
    catalog.leer.mockResolvedValue([product('Impresora FDM | Basico')]);
    const quote = await service.quote(request(20), 'owner-1');
    expect(quote.lineas[0]).toMatchObject({
      pesoEstado: 'PESO_NO_DETERMINABLE',
      pesoNetoUnitarioMiligramos: null,
    });
    expect(quote).toMatchObject({
      pesoTotalMiligramos: null,
      pesoConocidoMiligramos: '0',
      envio: { costo: '1500.00', gratuitoPorPeso: false },
    });
  });

  it.each([
    [9, '9000000', false, '1500.00'],
    [10, '10000000', true, '0.00'],
  ])(
    'con %i kg conocidos mas un producto sin peso',
    async (quantity, known, free, cost) => {
      const filament = product('Grilon3 | PLA | 1kg | Premium | Blanco');
      filament.grupo = 'FILAMENTO 3D';
      const unknown = product('Boquilla Bronce | MK8 | 0.8mm');
      unknown.variantes[0].id = 'SKU-2';
      catalog.leer.mockResolvedValue([filament, unknown]);
      const quote = await service.quote(
        {
          ...request(1),
          productos: [
            { sku: 'SKU-1', cantidad: quantity },
            { sku: 'SKU-2', cantidad: 5 },
          ],
        },
        'owner-1',
      );
      expect(quote.pesoTotalMiligramos).toBeNull();
      expect(quote.pesoConocidoMiligramos).toBe(known);
      expect(quote.envio).toMatchObject({ gratuitoPorPeso: free, costo: cost });
      expect(quote.contratoWg.envio.costo).toBe(cost);
      expect(quote.compraHabilitada).toBe(false);
    },
  );

  it('revalida y devuelve presupuesto nuevo antes de cobrar si cambia la tarifa', async () => {
    const initial = await service.quote(request(1), 'owner-1');
    delivery.cotizarEnvio.mockResolvedValue({
      moneda: 'PES',
      costoTotal: 1800,
      costoTotalExacto: '1800.00',
      itemId: 'ENV',
    });
    const result = await service.revalidate(
      { cotizacionId: initial.cotizacionId, solicitud: request(1) },
      'owner-1',
    );
    expect(result).toMatchObject({ vigente: false, puedeCobrar: false });
    expect(result.diferencias).toEqual(
      expect.arrayContaining(['ENVIO', 'TOTAL']),
    );
    expect(result.cotizacion.envio.costo).toBe('1800.00');
  });

  it('envia a WG el precio con IVA individual y un renglon reproducible', async () => {
    const taxed = product('Peso neto: 1 kg', 'PES', '1234.5678');
    taxed.variantes[0].comercialWg.precios.MINORISTA.fiscal.alicuota.valor =
      '10.50';
    catalog.leer.mockResolvedValue([taxed]);
    const quote = await service.quote(
      { ...request(3), entrega: { modo: 'pickup' } },
      'owner-1',
    );
    // 1234.5678 * 1.105 = 1364.197419 -> 1364.1974; x3 = 4092.5922
    expect(quote.contratoWg.items[0].precio).toBe('1364.1974');
    expect(quote.lineas[0]).toMatchObject({
      precioUnitarioPesos: '1234.5678',
      precioUnitarioFinalPesos: '1364.1974',
      subtotalCentavos: '409259',
    });
  });

  it('resuelve el SKU sin espacios y envia a WG el identificador exacto', async () => {
    const spaced = product();
    spaced.variantes[0].id = 'KIT AGUJAS ';
    catalog.leer.mockResolvedValue([spaced]);
    const quote = await service.quote(
      {
        ...request(1),
        productos: [{ sku: 'KIT AGUJAS', cantidad: 1 }],
        entrega: { modo: 'pickup' },
      },
      'owner-1',
    );
    expect(quote.lineas[0].sku).toBe('KIT AGUJAS ');
    expect(quote.contratoWg.items[0].item).toBe('KIT AGUJAS ');
  });

  describe('descuentos por transferencia', () => {
    const filament = (id: string, description = 'PLA. Peso neto: 1 kg') => {
      const result = product(description);
      result.grupo = 'FILAMENTO 3D';
      result.variantes[0].id = id;
      result.variantes[0].comercialWg.disponibleWeb = 100;
      return result;
    };
    const transfer = (...productos: { sku: string; cantidad: number }[]) =>
      service.quote(
        {
          ...request(1),
          productos,
          medio: 'transfer',
          factura: 'X',
          entrega: { modo: 'pickup' },
        },
        'owner-1',
      );
    const identity = (marca: string | null, material: string | null) => ({
      marca,
      material,
    });

    it.each([
      [4, '15.00'],
      [5, '17.00'],
      [10, '20.00'],
      [50, '22.00'],
    ])('%i unidades elegibles descuentan %s', async (quantity, expected) => {
      catalog.leer.mockResolvedValue([filament('F-1')]);
      attributes.leerIdentidades.mockResolvedValue(
        new Map([['F-1', identity('Grilon3', 'PLA')]]),
      );
      const quote = await transfer({ sku: 'F-1', cantidad: quantity });
      expect(quote.lineas[0].descuentoPorcentaje).toBe(expected);
      expect(attributes.leerIdentidades).toHaveBeenCalledTimes(
        quantity < 5 ? 0 : 1,
      );
    });

    it('suma cantidades entre filamentos elegibles, no las de los demas', async () => {
      catalog.leer.mockResolvedValue([
        filament('F-1'),
        filament('F-2'),
        filament('F-3'),
      ]);
      attributes.leerIdentidades.mockResolvedValue(
        new Map([
          ['F-1', identity('Grilon3', 'PLA')],
          ['F-2', identity('Elegoo', 'PLA')],
          ['F-3', identity('Grilon3', 'ABS')],
        ]),
      );
      const quote = await transfer(
        { sku: 'F-1', cantidad: 3 },
        { sku: 'F-2', cantidad: 2 },
        { sku: 'F-3', cantidad: 20 },
      );
      expect(quote.lineas.map((line) => line.descuentoPorcentaje)).toEqual([
        '17.00',
        '17.00',
        '15.00',
      ]);
    });

    it.each([
      [null, 'PLA'],
      ['Grilon3', null],
    ])('bloquea si Marca=%s y Material=%s', async (marca, material) => {
      catalog.leer.mockResolvedValue([filament('F-1')]);
      attributes.leerIdentidades.mockResolvedValue(
        new Map([['F-1', identity(marca, material)]]),
      );
      await expect(transfer({ sku: 'F-1', cantidad: 5 })).rejects.toMatchObject(
        {
          response: { code: 'DESCUENTO_NO_DETERMINABLE' },
        },
      );
    });

    it('bloquea un filamento elegible sin peso neto en vez de asumir 15%', async () => {
      catalog.leer.mockResolvedValue([filament('F-1', 'PLA | Kit 20 Colores')]);
      attributes.leerIdentidades.mockResolvedValue(
        new Map([['F-1', identity('Grilon3', 'PLA')]]),
      );
      await expect(transfer({ sku: 'F-1', cantidad: 5 })).rejects.toMatchObject(
        {
          response: { code: 'DESCUENTO_NO_DETERMINABLE' },
        },
      );
    });

    it('informa la caida de la lectura auxiliar sin inventar descuento', async () => {
      catalog.leer.mockResolvedValue([filament('F-1')]);
      attributes.leerIdentidades.mockRejectedValue(new Error('detalle SQL'));
      await expect(transfer({ sku: 'F-1', cantidad: 5 })).rejects.toMatchObject(
        {
          status: 503,
          response: { code: 'ATRIBUTOS_NO_DISPONIBLES' },
        },
      );
    });

    it('aplica 6,38% a los lapices 3D de cualquier color solo por transferencia', async () => {
      catalog.leer.mockResolvedValue(
        ['BLANCO', 'NEGRO'].map((color) => {
          const result = filament(`HB-LAPIZ3D-${color}`);
          result.grupo = 'COMPLEMENTOS PARA IMPRESION 3D';
          return result;
        }),
      );
      const productos = [
        { sku: 'HB-LAPIZ3D-BLANCO', cantidad: 1 },
        { sku: 'HB-LAPIZ3D-NEGRO', cantidad: 10 },
      ];
      const quote = await transfer(...productos);
      expect(quote.lineas.map((line) => line.descuentoPorcentaje)).toEqual([
        '6.38',
        '6.38',
      ]);
      const online = await service.quote(
        {
          ...request(1),
          productos,
          factura: 'X',
          entrega: { modo: 'pickup' },
        },
        'owner-1',
      );
      expect(online.lineas.map((line) => line.descuentoPorcentaje)).toEqual([
        '0.00',
        '0.00',
      ]);
    });

    it('aplica el combo mate + bombilla solo por transferencia', async () => {
      const part = (id: string) => {
        const result = filament(id);
        result.grupo = 'COMPLEMENTOS PARA IMPRESION 3D';
        return result;
      };
      catalog.leer.mockResolvedValue([
        part('INS-MATE-BLAN'),
        part('INS-BOMB-NEGR'),
      ]);
      const productos = [
        { sku: 'INS-MATE-BLAN', cantidad: 2 },
        { sku: 'INS-BOMB-NEGR', cantidad: 1 },
      ];
      const quote = await transfer(...productos);
      expect(
        quote.contratoWg.items.map((i) => [i.item, i.cantidad, i.ajuste]),
      ).toEqual([
        ['INS-BOMB-NEGR', 1, -11.7],
        ['INS-MATE-BLAN', 1, -11.7],
        ['INS-MATE-BLAN', 1, 0],
      ]);
      expect(quote.totalCentavos).toBe('27660');
      const online = await service.quote(
        {
          ...request(1),
          productos,
          factura: 'X',
          entrega: { modo: 'pickup' },
        },
        'owner-1',
      );
      expect(online.totalCentavos).toBe('30000');
    });

    it('suma las presentaciones de un mismo complemento', async () => {
      const cup = (id: string) => {
        const result = filament(id);
        result.grupo = 'COMPLEMENTOS PARA IMPRESION 3D';
        return result;
      };
      catalog.leer.mockResolvedValue([
        cup('INS-MATE-BLAN'),
        cup('INS-MATE-NEGR'),
      ]);
      const quote = await transfer(
        { sku: 'INS-MATE-BLAN', cantidad: 6 },
        { sku: 'INS-MATE-NEGR', cantidad: 4 },
      );
      expect(quote.lineas.map((line) => line.descuentoPorcentaje)).toEqual([
        '14.30',
        '14.30',
      ]);
      expect(attributes.leerIdentidades).not.toHaveBeenCalled();
    });
  });
});
