import {
  convertirPrecioAPesos4,
  moneyFromCents,
  normalizarSolicitudV3,
  precioConIvaPesos4,
  resolverPesoNeto,
  subtotalLineaCentavos,
} from './checkout-wg-v3.domain';

describe('checkout WG V3 domain', () => {
  it.each([
    ['Peso neto: 1 kg', '1000000'],
    ['CONT. NETO 750 g', '750000'],
    ['neto 1,250 kg', '1250000'],
    ['Contenido Neto 500 grs.', '500000'],
    ['Peso neto: 1 kg (embalado 1,3 kg)', '1000000'],
    ['Peso neto 1kg | Diametro 1.75 mm | Bobina 200 mm', '1000000'],
    ['Peso neto 1 kg. Neto: 1000 g', '1000000'],
  ])('resuelve peso neto explicito: %s', (description, expected) => {
    expect(resolverPesoNeto(description)).toMatchObject({
      estado: 'determinado',
      miligramos: BigInt(expected),
    });
  });

  it.each([
    [null, 'DESCRIPCION_AUSENTE'],
    ['Peso embalado 10 kg', 'MARCADOR_NETO_AUSENTE'],
    ['Peso neto 1 kg / neto 750 g', 'VALOR_AMBIGUO'],
    ['Filamento PLA 1 KG', 'MARCADOR_NETO_AUSENTE'],
    ['Peso con embalaje 1,3 kg', 'MARCADOR_NETO_AUSENTE'],
    ['Soporte magneto 5 g', 'MARCADOR_NETO_AUSENTE'],
    ['Contenido neto 500 ml', 'VALOR_NO_INTERPRETABLE'],
    ['Peso neto con embalaje 1,3 kg', 'VALOR_NO_INTERPRETABLE'],
    ['Pack. Peso neto 1 kg x 2', 'VALOR_AMBIGUO'],
    ['Kit. Contenido neto 250 g c/u', 'VALOR_AMBIGUO'],
    ['Peso neto 2x500 g. Neto 1 kg', 'VALOR_AMBIGUO'],
    ['Peso neto 1.000 g', 'VALOR_AMBIGUO'],
    ['Peso neto 0 g', 'VALOR_INVALIDO'],
  ])('bloquea pesos no determinables', (description, reason) => {
    expect(resolverPesoNeto(description)).toEqual({
      estado: 'no_determinable',
      motivo: reason,
    });
  });

  describe('formatos reales de la captura WG', () => {
    it.each([
      ['Grilon3 | PLA | 1kg | Premium Nacional | Blanco', '1000000'],
      [
        'Grilon3 | MAXIFILL ABS | 2.5kg | Premium Nacional | Turquesa',
        '2500000',
      ],
      ['Grilon3 | PLA | 4kg | Premium Nacional | Negro', '4000000'],
      ['3nMax Se | PLA+ Matte | 750gr | Estandar Nacional | Celeste', '750000'],
      ['Grilon3 | PLA Flex | 500gr | Premium Nacional | Negro', '500000'],
    ])('filamento: %s', (description, expected) => {
      expect(resolverPesoNeto(description, true)).toMatchObject({
        estado: 'determinado',
        miligramos: BigInt(expected),
      });
      expect(resolverPesoNeto(description).estado).toBe('no_determinable');
    });

    it.each([
      'Grilon3 | PLA | Kit 20 Colores | Premium Nacional | 10m/color',
      'Delivery Express (2hs) | Gran Mendoza | Hasta 2 km | 10KG Max.',
      'Envio Malargüe hasta 10kg | Transporte Iselin',
      'Boquilla Bronce | MK8 | M6 | 0.8mm | Series Ender',
      'Termistor Hotend | Creality | 100k | 1m | Series Ender',
      'Correa | Creality | GT2 6mm x 71cm | Eje Y',
    ])('no toma un peso de: %s', (description) => {
      expect(resolverPesoNeto(description, true)).toEqual({
        estado: 'no_determinable',
        motivo: 'MARCADOR_NETO_AUSENTE',
      });
    });

    it('no elige entre dos tramos distintos y prioriza el rotulo neto', () => {
      expect(resolverPesoNeto('Marca | PLA | 1kg | 750gr', true)).toEqual({
        estado: 'no_determinable',
        motivo: 'VALOR_AMBIGUO',
      });
      expect(
        resolverPesoNeto('Marca | PLA | 1.2kg | Peso neto 1 kg', true),
      ).toMatchObject({ miligramos: 1000000n });
    });
  });

  it('convierte DOL una sola vez con bas_moneda y redondea a pesos enteros', () => {
    expect(convertirPrecioAPesos4('10.0100', 'DOL', '999.9500')).toEqual({
      unidadesPesos4: 10009n * 10000n,
      precioUnitarioPesos: '10009',
      monedaOrigen: 'DOL',
      cotizacionDolar: '999.9500',
    });
  });

  it('redondea el renglon a centavos despues de IVA y descuento', () => {
    const cents = subtotalLineaCentavos(
      precioConIvaPesos4(100_0000n, '10.50'),
      3,
      '17.00',
    );
    expect(moneyFromCents(cents)).toBe('275.15');
  });

  it('ignora espacios perifericos del SKU y conserva los interiores', () => {
    const base = {
      version: 1 as const,
      medio: 'online' as const,
      factura: 'X' as const,
      documento: { tipo: 'DNI' as const, numero: '12345678' },
      entrega: { modo: 'pickup' as const },
    };
    expect(
      normalizarSolicitudV3({
        ...base,
        productos: [
          { sku: 'KIT  PRUEBA ', cantidad: 1 },
          { sku: 'KIT  PRUEBA', cantidad: 2 },
        ],
      }).productos,
    ).toEqual([{ sku: 'KIT  PRUEBA', cantidad: 3 }]);
    expect(() =>
      normalizarSolicitudV3({
        ...base,
        productos: [{ sku: ' ENV-10K', cantidad: 1 }],
      }),
    ).toThrow('ENV');
  });

  it('rechaza ENV y canonicaliza pin y productos', () => {
    const valid = normalizarSolicitudV3({
      version: 1,
      productos: [
        { sku: 'SKU-1', cantidad: 1 },
        { sku: 'SKU-1', cantidad: 2 },
      ],
      medio: 'online',
      factura: 'X',
      documento: { tipo: 'DNI', numero: '12.345.678' },
      entrega: {
        modo: 'shipping',
        revision: 1,
        pin: { latitud: '-32.9', longitud: '-68.8' },
        direccion: {
          calle: 'San Martin',
          numero: '1',
          sinNumero: false,
          localidad: 'Mendoza',
          departamento: 'Capital',
          provincia: 'Mendoza',
          pais: 'ar',
          codigoPostal: '5500',
        },
      },
    });
    expect(valid.productos).toEqual([{ sku: 'SKU-1', cantidad: 3 }]);
    expect(valid.entrega).toMatchObject({
      pin: { latitud: '-32.9', longitud: '-68.8' },
    });
    expect(() =>
      normalizarSolicitudV3({
        ...valid,
        productos: [{ sku: 'ENV-10K-GM-DELIVERY', cantidad: 1 }],
      }),
    ).toThrow('ENV');
  });
});
