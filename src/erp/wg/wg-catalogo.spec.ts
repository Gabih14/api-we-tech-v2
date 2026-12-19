import { ConfigService } from '@nestjs/config';
import { WgCatalogoService } from './wg-catalogo.service';
import { WgApiError } from './wg-api-error';
import {
  mapearItemCatalogoWg,
  proyectarCatalogoWg,
} from './wg-catalogo.mapper';
import { StkItemService } from '../../stk-item/stk-item.service';
import { NgErpOperations } from '../ng-erp-operations';
import { WgApiClient } from './wg-api.client';

// Respuestas simuladas del contrato documental del 09/12. No son fixtures reales.
const item = (extra: Record<string, unknown> = {}) => ({
  id: 'TEST-PLA-NEGR',
  padre: 'TEST-PLA-GENE',
  descripcion: 'PLA negro WG',
  visible: true,
  esPadre: false,
  discontinuado: false,
  existencia: '20',
  comprometido: '18',
  disponibleWeb: '1',
  precios: { MINORISTA: { precio: '32940.0000', moneda: 'PES' } },
  ...extra,
});
const pagina = (items: unknown[], total = items.length, numero = 1) => ({
  total,
  pagina: numero,
  porPagina: 200,
  items: items.map(v => ({ ...(v as Record<string, unknown>), padre: null })),
});
const configPrueba = {
  WG_LECTURAS_ACTIVAS: 'true',
  WG_CATALOGO_MAYORISTA_AUTORIZADO: 'true',
  APP_ENV: 'test',
  WG_API_ACTIVA: 'false',
  WG_DESPACHO_ACTIVO: 'false',
  WG_CATALOGO_MONEDA: 'PES',
  ERP_SOLO_LECTURA: 'true',
};

function catalogoNg() {
  const armado = Object.create(StkItemService.prototype) as any;
  const variantes = ['NEGR', 'BLAN'].map((color) => ({
    id: `TEST-PLA-${color}`,
    idPadre: 'TEST-PLA-GENE',
    grupo: 'FILAMENTO 3D',
    descripcion: `PLA ${color}`,
    visible: true,
    familia: 'FIL',
    stkExistencias: [{ cantidad: '999', comprometido: '0' }],
    stkPrecios: [
      { lista: 'MINORISTA', precioVta: '99999', moneda: { id: 'PES' } },
    ],
  }));
  const atributos = new Map(
    variantes.map((v) => [
      v.id,
      [
        {
          clase: 'Peso Neto',
          valor: v.id.endsWith('NEGR') ? '1KG' : '2.5KG',
          orden: 1,
        },
        {
          clase: 'Colores',
          valor: v.id.endsWith('NEGR') ? 'Negro' : 'Blanco',
          color: '#000000',
          orden: 2,
        },
      ],
    ]),
  );
  return [armado.armarProducto('padre:TEST-PLA-GENE', variantes, atributos)];
}

describe('Catalogo WG: proyeccion exacta y estructura React', () => {
  it.each(['BLANCO', 'NEGRO'])(
    'publica 6,38%% para lapiz 3D %s con precio WG',
    (color) => {
      const ng = catalogoNg();
      const id = `HB-LAPIZ3D-${color}`;
      ng[0].grupo = 'COMPLEMENTOS PARA IMPRESION 3D';
      ng[0].variantes = [{ ...ng[0].variantes[0], id }];
      const remotos = new Map([
        [
          id,
          mapearItemCatalogoWg(
            item({
              id,
              padre: null,
              precios: { MINORISTA: { precio: '34090.0000', moneda: 'PES' } },
            }),
          ),
        ],
      ]);
      const [salida] = proyectarCatalogoWg(ng, remotos, undefined, 'PES');
      expect(salida.variantes[0].promotionalPrice).toBe('31915.06');
      expect(salida.variantes[0].promotions).toMatchObject([
        { kind: 'INDIVIDUAL', tiers: [{ minimumQuantity: 1, percentage: 6.38 }] },
      ]);
    },
  );

  it('conserva pesos, colores, opciones, IDs y no usa el stock NG ni recalcula el colchon', () => {
    const ng = catalogoNg();
    const original = JSON.stringify(ng);
    const remotos = new Map([
      ['TEST-PLA-NEGR', mapearItemCatalogoWg(item())],
      [
        'TEST-PLA-BLAN',
        mapearItemCatalogoWg(item({ id: 'TEST-PLA-BLAN', disponibleWeb: 0 })),
      ],
    ]);
    const [salida] = proyectarCatalogoWg(ng, remotos, undefined, 'PES');
    const negro = salida.variantes.find((v) => v.id === 'TEST-PLA-NEGR')!;
    expect(negro).toMatchObject({
      stock: 1,
      pesoKg: 1,
      precioVtaCotizadoMin: '32940.0000',
      promotionalPrice: '27999.00',
      idPadre: 'TEST-PLA-GENE',
      opciones: { Colores: 'Negro' },
    });
    expect(
      salida.variantes.find((v) => v.id === 'TEST-PLA-BLAN'),
    ).toMatchObject({ stock: 0, pesoKg: 2.5 });
    expect(salida.dimensiones).toEqual(ng[0].dimensiones);
    expect(JSON.stringify(ng)).toBe(original);
  });

  it('mantiene texto y minimo exactos por encima de la precision de Number', () => {
    const remotos = new Map([
      [
        'TEST-PLA-NEGR',
        mapearItemCatalogoWg(
          item({
            precios: {
              MINORISTA: { precio: '9007199254740993.0001', moneda: 'PES' },
            },
          }),
        ),
      ],
      [
        'TEST-PLA-BLAN',
        mapearItemCatalogoWg(
          item({
            id: 'TEST-PLA-BLAN',
            precios: {
              MINORISTA: { precio: '9007199254740992.9999', moneda: 'PES' },
            },
          }),
        ),
      ],
    ]);
    const [salida] = proyectarCatalogoWg(
      catalogoNg(),
      remotos,
      undefined,
      'PES',
    );
    expect(salida.precioDesde).toBe('9007199254740992.9999');
    expect(
      salida.variantes.find((v) => v.id === 'TEST-PLA-NEGR')
        ?.precioVtaCotizadoMin,
    ).toBe('9007199254740993.0001');
  });

  it('no presenta moneda extranjera como pesos ni toma cotizacion NG', () => {
    const remotos = new Map([
      [
        'TEST-PLA-NEGR',
        mapearItemCatalogoWg(
          item({
            precios: { MINORISTA: { precio: '50.0001', moneda: 'DOL' } },
          }),
        ),
      ],
    ]);
    const [salida] = proyectarCatalogoWg(
      catalogoNg(),
      remotos,
      undefined,
      'PES',
    );
    expect(
      salida.variantes.find((v) => v.id === 'TEST-PLA-NEGR'),
    ).toMatchObject({
      visible: false,
      stock: 0,
      precioVtaCotizadoMin: null,
      preciosWg: { MINORISTA: { precio: '50.0001', moneda: 'DOL' } },
    });
    expect(salida.precioDesde).toBeNull();
  });

  it.each([
    { visible: false },
    { discontinuado: true },
    { esPadre: true },
    { precios: {} },
  ])('oculta comercialmente %j sin usar precio/stock NG', (extra) => {
    const remotos = new Map([
      ['TEST-PLA-NEGR', mapearItemCatalogoWg(item(extra))],
    ]);
    const [salida] = proyectarCatalogoWg(
      catalogoNg(),
      remotos,
      undefined,
      'PES',
    );
    expect(
      salida.variantes.every(
        (v) => !v.visible && v.stock === 0 && v.precioVtaCotizadoMin === null,
      ),
    ).toBe(true);
  });

  it('MAYORISTA conserva precio e invoice usa solo listas WG', () => {
    const retail = new Map([
      [
        'TEST-PLA-NEGR',
        mapearItemCatalogoWg(
          item({
            precios: {
              MINORISTA: { precio: '10.0100', moneda: 'PES' },
              'MINORISTA CON IVA': { precio: '12.1121', moneda: 'PES' },
            },
          }),
        ),
      ],
    ]);
    const wholesale = new Map([
      [
        'TEST-PLA-NEGR',
        mapearItemCatalogoWg(
          item({
            precios: { MAYORISTA: { precio: '8.1234', moneda: 'PES' } },
          }),
        ),
      ],
    ]);
    const [salida] = proyectarCatalogoWg(
      catalogoNg(),
      retail,
      wholesale,
      'PES',
    );
    expect(salida.wholesalePriceFrom).toBe('8.1234');
    expect(
      salida.variantes.find((v) => v.id === 'TEST-PLA-NEGR'),
    ).toMatchObject({
      invoicePrice: '12.1121',
      wholesalePrice: '8.1234',
      promotionalPrice: '8.51',
    });
  });

  it.each([
    { disponibleWeb: undefined },
    { disponibleWeb: null },
    { disponibleWeb: '' },
    { disponibleWeb: -1 },
    { disponibleWeb: false },
    { disponibleWeb: 'NaN' },
    { visible: undefined },
    { esPadre: 'false' },
    { discontinuado: null },
    { padre: undefined },
    { id: '' },
    { precios: undefined },
    { precios: { MINORISTA: { precio: 10.01, moneda: 'PES' } } },
    { precios: { MINORISTA: { precio: '10.12345', moneda: 'PES' } } },
    { precios: { MINORISTA: { precio: '10.01', moneda: null } } },
    { precios: { MINORISTA: { precio: '-1.00', moneda: 'PES' } } },
  ])('rechaza campos incompletos/invalidos %j', (extra) => {
    expect(() => mapearItemCatalogoWg(item(extra))).toThrow('Contrato');
  });
});

describe('Catalogo WG: paginas, cache y errores sin respaldo comercial NG', () => {
  let config: ConfigService;
  let wg: { leerItems: jest.Mock };
  let ng: { leerCatalogo: jest.Mock };
  let service: WgCatalogoService;
  let ahora: number;
  beforeEach(() => {
    ahora = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => ahora);
    config = new ConfigService({ ...configPrueba });
    wg = { leerItems: jest.fn().mockResolvedValue(pagina([item()])) };
    ng = { leerCatalogo: jest.fn().mockResolvedValue(catalogoNg()) };
    service = new WgCatalogoService(
      config,
      ng as unknown as NgErpOperations,
      wg as unknown as WgApiClient,
    );
  });
  afterEach(() => jest.restoreAllMocks());

  it('con flag false delega exactamente a NG y no necesita credenciales WG', async () => {
    config.set('WG_LECTURAS_ACTIVAS', 'false');
    const esperado = catalogoNg();
    ng.leerCatalogo.mockResolvedValue(esperado);
    const filtros = { material: 'PLA' };
    expect(await service.leer(filtros, true)).toBe(esperado);
    expect(ng.leerCatalogo).toHaveBeenCalledWith(filtros, true);
    expect(wg.leerItems).not.toHaveBeenCalled();
  });

  it('coalesce solicitudes y comparte instantanea entre filtros sin N+1', async () => {
    await Promise.all([service.leer(), service.leer({ color: 'Negro' })]);
    await service.leer();
    expect(wg.leerItems).toHaveBeenCalledTimes(1);
    expect(wg.leerItems).toHaveBeenCalledWith(1, 200, 'MINORISTA');
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
  });

  it('solicita MAYORISTA solo cuando corresponde y conserva MINORISTA', async () => {
    wg.leerItems.mockImplementation((_p, _n, lista) =>
      Promise.resolve(
        pagina([
          item({
            precios: {
              [lista]: {
                precio: lista === 'MAYORISTA' ? '25000.1234' : '32940.00',
                moneda: 'PES',
              },
            },
          }),
        ]),
      ),
    );
    const salida = await service.leer({}, true);
    expect(wg.leerItems.mock.calls).toEqual([
      [1, 200, 'MINORISTA'],
      [1, 200, 'MAYORISTA'],
    ]);
    expect(salida[0].wholesalePriceFrom).toBe('25000.1234');
    expect(salida[0].precioDesde).toBe('32940.00');
  });

  it('lee 201 items en dos paginas sin usar desde ni solicitudes por SKU', async () => {
    wg.leerItems
      .mockResolvedValueOnce(
        pagina(
          Array.from({ length: 200 }, (_, n) => item({ id: `TEST-${n}` })),
          201,
        ),
      )
      .mockResolvedValueOnce(pagina([item()], 201, 2));
    await expect(service.leer()).resolves.toBeDefined();
    expect(wg.leerItems.mock.calls).toEqual([
      [1, 200, 'MINORISTA'],
      [2, 200, 'MINORISTA'],
    ]);
  });

  it.each([
    pagina([item()], 201),
    pagina([item(), item()]),
    pagina([], 1),
    { ...pagina([item()]), total: '1' },
    { ...pagina([item()]), pagina: 2 },
    { ...pagina([item()]), porPagina: 500 },
    pagina([], 10001),
  ])('rechaza paginas incompletas o invalidas', async (body) => {
    wg.leerItems.mockResolvedValue(body);
    await expect(service.leer()).rejects.toMatchObject({ status: 503 });
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
  });

  it('rechaza una falla en la ultima pagina sin publicar la primera', async () => {
    wg.leerItems
      .mockResolvedValueOnce(
        pagina(
          Array.from({ length: 200 }, (_, n) => item({ id: `TEST-${n}` })),
          201,
        ),
      )
      .mockRejectedValueOnce(new WgApiError('recuperable', 'red'));
    await expect(service.leer()).rejects.toMatchObject({ status: 503 });
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
  });

  it.each([401, 403, 429, 500, 503])(
    'HTTP %s no cae a NG ni expone detalles',
    async (status) => {
      wg.leerItems.mockRejectedValue(
        new WgApiError('configuracion', 'dato privado', status, {
          token: 'secreto',
        }),
      );
      const error = await service.leer().catch((e) => e);
      expect(error.getResponse()).toMatchObject({
        code: 'ERR_CATALOGO_WG_NO_DISPONIBLE',
      });
      expect(JSON.stringify(error.getResponse())).not.toMatch(
        /privado|secreto/,
      );
      expect(ng.leerCatalogo).not.toHaveBeenCalled();
    },
  );

  it('429 sin cabecera espera un minuto sin repetir solicitudes', async () => {
    wg.leerItems.mockRejectedValueOnce(
      new WgApiError('recuperable', 'limite', 429),
    );
    await expect(service.leer()).rejects.toMatchObject({ status: 503 });
    ahora += 59_999;
    await expect(service.leer()).rejects.toMatchObject({ status: 503 });
    expect(wg.leerItems).toHaveBeenCalledTimes(1);
    ahora += 1;
    await service.leer();
    expect(wg.leerItems).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, undefined])(
    'no insiste ante autenticacion/permisos/TLS (%s) hasta reiniciar',
    async (status) => {
      wg.leerItems.mockRejectedValue(
        new WgApiError('configuracion', 'no verificable', status),
      );
      const error = await service.leer().catch((e) => e);
      expect(error.getResponse()).toMatchObject({ retryable: false });
      ahora += 15 * 60_000;
      await expect(service.leer()).rejects.toMatchObject({ status: 503 });
      expect(wg.leerItems).toHaveBeenCalledTimes(1);
    },
  );

  it('respeta Retry-After y no reemplaza cache vencida con stock NG', async () => {
    await service.leer();
    ahora += 30_001;
    wg.leerItems.mockRejectedValueOnce(
      new WgApiError('recuperable', 'limite', 429, undefined, 120_000),
    );
    await expect(service.leer()).rejects.toMatchObject({ status: 503 });
    ahora += 60_000;
    await expect(service.leer()).rejects.toMatchObject({ status: 503 });
    expect(wg.leerItems).toHaveBeenCalledTimes(2);
  });

  it('relee stock sin desde al vencer la cache aunque la ficha no cambie', async () => {
    await service.leer();
    ahora += 30_000;
    wg.leerItems.mockResolvedValue(pagina([item({ disponibleWeb: 0 })]));
    const salida = await service.leer();
    expect(
      salida[0].variantes.find((v) => v.id === 'TEST-PLA-NEGR')?.stock,
    ).toBe(0);
    expect(wg.leerItems).toHaveBeenCalledTimes(2);
  });

  it('no extiende frescura si el recorrido tarda mas de 30 segundos', async () => {
    wg.leerItems.mockImplementation(async () => {
      ahora += 30_001;
      return pagina([item()]);
    });
    await expect(service.leer()).rejects.toMatchObject({ status: 503 });
  });

  it('no consulta NG aunque sus metadatos fallen o sean lentos', async () => {
    ng.leerCatalogo.mockImplementation(async () => {
      ahora += 30_001;
      return catalogoNg();
    });
    await expect(service.leer()).resolves.toBeDefined();
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
  });

  it.each(['production', 'staging', undefined])(
    'no activa catalogo fuera de test (%s)',
    async (env) => {
      config.set('APP_ENV', env);
      await expect(service.leer()).rejects.toMatchObject({ status: 503 });
      expect(wg.leerItems).not.toHaveBeenCalled();
    },
  );
});
