import { ConfigService } from '@nestjs/config';
import { WgCatalogoService } from './wg-catalogo.service';
import { mapearItemCatalogoWg } from './wg-catalogo.mapper';
import { catalogoPublicoWg } from './wg-catalogo-publico';
import { SeoService } from '../../seo/seo.service';
import { ColorsController } from '../../colors/colors.controller';
const raw = (extra: Record<string, unknown> = {}) => ({
  id: 'TEST-SKU',
  padre: null,
  descripcion: 'Producto de prueba',
  visible: true,
  esPadre: false,
  discontinuado: false,
  disponibleWeb: '2',
  grupo: 'FILAMENTO 3D',
  subgrupo: null,
  familia: 'TEST-FAMILIA',
  rubro: null,
  grupoWeb: { id: 'TEST-GW', nombre: 'Prueba' },
  grupoWebHeredado: false,
  fotos: 2,
  modificado: '2026-12-14 10:00:00',
  precios: {
    MINORISTA: {
      precio: '12345.6789',
      moneda: 'PES',
      ivainc: false,
      alicuota: '21.00',
      vigencia: null,
    },
    MAYORISTA: { precio: '1.00', moneda: 'PES' },
  },
  ...extra,
});
const map = (...rows: Record<string, unknown>[]) =>
  new Map(
    rows.map((x) => {
      const v = mapearItemCatalogoWg(x);
      return [v.id, v];
    }),
  );
const project = (...rows: Record<string, unknown>[]) =>
  catalogoPublicoWg(map(...rows), undefined, 'PES', 100000, 130000);
describe('V2: catalogo comercial WG sin NG', () => {
  it.each(['', ' TEST ', 'x'.repeat(257)])(
    'no interpreta padre invalido como raiz %s',
    (padre) => {
      expect(() => mapearItemCatalogoWg(raw({ padre }))).toThrow();
    },
  );

  it('preserva campos documentados, importes exactos y ausencia fiscal', () => {
    const [p] = project(raw());
    const v = p.variantes[0];
    expect(p).toMatchObject({
      fuente: 'WG',
      grupo: 'FILAMENTO 3D',
      grupoWeb: 'Prueba',
      precioDesde: '12345.6789',
      lecturaWg: { compraHabilitada: false },
    });
    expect(v).toMatchObject({
      pesoKg: null,
      fotoUrl: null,
      invoicePrice: null,
      promotionalPrice: '10493.83',
      stock: 2,
      disponibilidadConfirmada: true,
    });
    expect(v.comercialWg.campos.fotos).toEqual({ estado: 'valido', valor: 2 });
    expect(v.comercialWg.precios.MINORISTA.fiscal).toEqual({
      ivainc: { estado: 'valido', valor: false },
      alicuota: { estado: 'valido', valor: '21.00' },
      vigencia: { estado: 'nulo' },
    });
    expect(v.comercialWg.precios).not.toHaveProperty('MAYORISTA');
    expect(p.dimensiones).toEqual([]);
    expect(v.atributos).toEqual([]);
  });
  it.each(['BLANCO', 'NEGRO', 'AZUL'])(
    'publica el precio de transferencia del lapiz 3D %s sin atributos',
    (color) => {
      const [p] = project(raw({
        id: `HB-LAPIZ3D-${color}`,
        grupo: 'COMPLEMENTOS PARA IMPRESION 3D',
        disponibleWeb: 0,
        precios: {
          MINORISTA: { precio: '34090.0000', moneda: 'PES' },
        },
      }));
      expect(p.variantes[0]).toMatchObject({
        precioVtaCotizadoMin: '34090.0000',
        promotionalPrice: '31915.06',
        stock: 0,
        atributos: [],
      });
    },
  );

  it.each([
    ['INS-MATE-BLAN', 'COMPLEMENTOS PARA IMPRESION 3D', null],
    ['ADH-CIANO-M100', 'COMPLEMENTOS PARA IMPRESION 3D', null],
    ['HB-LAPIZ3DX-BLANCO', 'COMPLEMENTOS PARA IMPRESION 3D', null],
    ['HB-LAPIZ3D-BLANCO', 'OTROS', null],
  ])('publica solo la promocion base aplicable a %s (%s)', (id, grupo, promo) => {
    const [p] = project(raw({
      id, grupo,
      precios: { MINORISTA: { precio: '10000.0000', moneda: 'PES' } },
    }));
    expect(p.variantes[0].promotionalPrice).toBe(promo);
  });

  it('publica tramos y componentes en el catalogo WG sin precio promocional base', () => {
    const [p] = project(raw({ id: 'INS-MATE-BLAN', grupo: 'COMPLEMENTOS PARA IMPRESION 3D' }));
    expect(p.variantes[0]).toMatchObject({
      promotionalPrice: null,
      promotions: [
        { kind: 'QUANTITY', quantityGroup: 'INS-MATE-GENE', tiers: [{ minimumQuantity: 10, percentage: 14.3 }] },
        { kind: 'COMBO', quantityUnit: 'pairs', components: [
          { role: 'mate', skus: ['INS-MATE-BLAN', 'INS-MATE-NEGR'] },
          { role: 'bombilla', skus: ['INS-BOMB-NEGR'] },
        ] },
      ],
    });
  });

  it.each([
    { MINORISTA: { precio: '34090.00', moneda: 'USD' } },
    { MINORISTA: { precio: '0.0000', moneda: 'PES' } },
    {},
  ])('no publica promocion sin precio minorista local positivo: %j', (precios) => {
    const [p] = project(raw({
      id: 'HB-LAPIZ3D-BLANCO',
      grupo: 'COMPLEMENTOS PARA IMPRESION 3D',
      precios,
    }));
    expect(p.variantes[0].promotionalPrice).toBeNull();
  });

  it('distingue ausencia, null e invalidez sin fabricar atributos', () => {
    const input = raw({ grupo: null, subgrupo: 15 });
    delete (input as any).familia;
    const v = project(input)[0].variantes[0];
    expect(v.comercialWg.campos.grupo).toEqual({ estado: 'nulo' });
    expect(v.comercialWg.campos.subgrupo).toEqual({ estado: 'invalido' });
    expect(v.comercialWg.campos.familia).toEqual({ estado: 'ausente' });
  });
  it('conserva el SKU exacto con espacios perifericos sin normalizarlo', () => {
    const item = mapearItemCatalogoWg(raw({ id: ' TEST-SKU ' }));
    expect(item.id).toBe(' TEST-SKU ');
  });
  it('acepta factorCaja entero positivo observado sin inferir cantidades', () => {
    const numeric = mapearItemCatalogoWg(raw({ factorCaja: 12 }));
    const nullable = mapearItemCatalogoWg(raw({ factorCaja: null }));
    const invalid = mapearItemCatalogoWg(raw({ factorCaja: 0 }));
    expect(numeric.campos.factorCaja).toEqual({ estado: 'valido', valor: 12 });
    expect(nullable.campos.factorCaja).toEqual({ estado: 'nulo' });
    expect(invalid.campos.factorCaja).toEqual({ estado: 'invalido' });
  });
  it('agrupa solo por padre real y clasificacion, nunca por prefijos o descripcion', () => {
    const rows = project(
      raw({
        id: 'TEST-P',
        padre: null,
        esPadre: true,
        visible: false,
        precios: {},
      }),
      raw({ id: 'TEST-A', padre: 'TEST-P' }),
      raw({ id: 'TEST-B', padre: 'TEST-P', disponibleWeb: 0 }),
      raw({ id: 'TEST-OTRO' }),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].variantes.map((v) => v.id)).toEqual(['TEST-A', 'TEST-B']);
    expect(
      rows.flatMap((p) => p.variantes).some((v) => v.id === 'TEST-P'),
    ).toBe(false);
  });
  it.each([
    [raw({ padre: 'MISSING' })],
    [
      raw({ id: 'TEST-P', padre: null }),
      raw({ id: 'TEST-A', padre: 'TEST-P' }),
    ],
    [raw({ id: 'TEST-A', padre: 'TEST-A' })],
  ])('bloquea relaciones faltantes o incoherentes', (...rows) =>
    expect(() => project(...rows)).toThrow(),
  );
  it.each([
    { precios: { MINORISTA: { precio: '1.00', moneda: 'USD' } } },
  ])('no publica variantes inoperables %j', (extra) => {
    const v = project(raw(extra))[0].variantes[0];
    expect(v.visible).toBe(false);
  });
  it.each([{visible:false},{discontinuado:true}])('no publica SKU ocultos o discontinuados %j', extra => {
    expect(project(raw(extra))).toEqual([]);
  });
  it('stock cero se conserva sin restar colchon ni simular disponibilidad', () => {
    const p = project(raw({ disponibleWeb: 0 }))[0];
    expect(p.variantes[0].stock).toBe(0);
    expect(p.lecturaWg.compraHabilitada).toBe(false);
  });
  it('precios mayores a la precision JS permanecen textuales', () => {
    const p = project(
      raw({
        precios: {
          MINORISTA: { precio: '9007199254740991.9999', moneda: 'PES' },
        },
      }),
    )[0];
    expect(p.precioDesde).toBe('9007199254740991.9999');
    expect(p.variantes[0].promotionalPrice).toBe('7656119366529843.20');
  });
  it('no usa lista mayorista recibida accidentalmente en una respuesta minorista', () => {
    const p = project(raw())[0];
    expect(p.variantes[0]).not.toHaveProperty('wholesalePrice');
    expect(JSON.stringify(p)).not.toContain('MAYORISTA');
  });
});
describe('V2: lectores comparten fuente y fallan cerrados', () => {
  let service: WgCatalogoService;
  let ng: any;
  let wg: any;
  let config: ConfigService;
  beforeEach(() => {
    config = new ConfigService({
      APP_ENV: 'test',
      WG_LECTURAS_ACTIVAS: 'true',
      WG_API_ACTIVA: 'false',
      WG_DESPACHO_ACTIVO: 'false',
      ERP_SOLO_LECTURA: 'true',
      WG_CATALOGO_MONEDA: 'PES',
    });
    ng = {
      leerCatalogo: jest.fn(() => {
        throw Error('NG prohibido');
      }),
      getFacetasAtributos: jest.fn(),
      leerItem: jest.fn(),
    };
    wg = {
      leerItems: jest.fn(async () => ({
        total: 1,
        pagina: 1,
        porPagina: 200,
        items: [raw()],
      })),
    };
    service = new WgCatalogoService(config, ng, wg);
  });
  it('facetas, ficha, colores y SEO no consultan NG; solo un GET minorista', async () => {
    expect(await service.facetas()).toEqual([
      { clase: 'Grupo Web', valores: [{ valor: 'Prueba', color: null }] },
    ]);
    expect(await service.ficha('TEST-SKU')).toEqual({
      id: 'TEST-SKU',
      idPadre: null,
    });
    const colors = jest.fn(() => {
      throw Error('NG color prohibido');
    });
    expect(
      await new ColorsController({ findAll: colors } as any, service).findAll(),
    ).toEqual([]);
    expect(await new SeoService(service).getProducts()).toEqual([]); // Sin imagen confirmada no se fabrica SEO.
    expect(wg.leerItems).toHaveBeenCalledTimes(1);
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
    expect(colors).not.toHaveBeenCalled();
  });
  it('no consulta MAYORISTA sin autorizacion WG independiente de Clerk', async () => {
    await expect(service.leer({}, true)).rejects.toMatchObject({ status: 503 });
    expect(wg.leerItems).not.toHaveBeenCalled();
  });
  it('catalogo vacio conserva identidad WG y compra bloqueada', async () => {
    wg.leerItems.mockResolvedValue({
      total: 0,
      pagina: 1,
      porPagina: 200,
      items: [],
    });
    expect(await service.respuesta()).toEqual({
      fuente: 'WG',
      productos: [],
      compraHabilitada: false,
    });
  });
  it('si WG falla, fallan tambien facetas, colores, ficha y SEO sin fallback', async () => {
    wg.leerItems.mockRejectedValue(Error('offline'));
    for (const read of [
      () => service.leer(),
      () => service.facetas(),
      () => service.colores(),
      () => service.ficha('TEST-SKU'),
      () => new SeoService(service).getProducts(),
    ])
      await expect(read()).rejects.toMatchObject({ status: 503 });
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
    expect(ng.getFacetasAtributos).not.toHaveBeenCalled();
    expect(ng.leerItem).not.toHaveBeenCalled();
  });
});
