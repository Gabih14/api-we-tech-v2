import { validateErpConfig } from './erp.config';

describe('Configuracion ERP E1-1', () => {
  it.each([undefined, 'false', false, ' FALSE '])(
    'selecciona NG con %s',
    (value) => {
      expect(validateErpConfig({ WG_API_ACTIVA: value }).WG_API_ACTIVA).toBe(
        false,
      );
    },
  );

  it.each(['true', true, ' TRUE '])('impide activar WG con %s', (value) => {
    expect(() => validateErpConfig({ WG_API_ACTIVA: value })).toThrow(
      'no esta implementado',
    );
  });

  it.each(['', '1', 'flase'])('rechaza configuracion ambigua %s', (value) => {
    expect(() => validateErpConfig({ WG_API_ACTIVA: value })).toThrow(
      'debe ser true o false',
    );
  });

  it('conserva las otras opciones sin requerir URL o token WG', () => {
    expect(validateErpConfig({ APP_ENV: 'test' })).toEqual({
      APP_ENV: 'test',
      WG_API_ACTIVA: false,
    });
  });

  const catalogo = {
    WG_LECTURAS_ACTIVAS: 'true',
    APP_ENV: 'test',
    ERP_SOLO_LECTURA: 'true',
    WG_CATALOGO_MONEDA: 'PES',
    WG_DESPACHO_ACTIVO: 'false',
  };
  it('permite solamente el catalogo aislado sin habilitar API de pedidos', () => {
    expect(validateErpConfig(catalogo).WG_API_ACTIVA).toBe(false);
  });
  it.each([
    { APP_ENV: 'production' },
    { APP_ENV: undefined },
    { WG_DESPACHO_ACTIVO: 'true' },
    { WG_API_ACTIVA: 'true' },
    { WG_CATALOGO_MONEDA: undefined },
    { ERP_SOLO_LECTURA: 'false' },
    { WG_LECTURAS_ACTIVAS: 'flase' },
  ])('rechaza configuracion insegura/ambigua %j', (extra) => {
    expect(() => validateErpConfig({ ...catalogo, ...extra })).toThrow();
  });
});
