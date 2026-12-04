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
});
