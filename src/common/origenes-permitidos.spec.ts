import { validateErpConfig } from '../erp/erp.config';
import {
  ORIGENES_HISTORICOS,
  esLaboratorioWg,
  origenesCors,
  origenesTienda,
} from './origenes-permitidos';

const lector = (env: Record<string, string>) => (k: string) => env[k];
const LAB = {
  APP_ENV: 'test',
  ERP_SOLO_LECTURA: 'true',
  CHECKOUT_WG_HTTP_ACTIVO: 'true',
  FRONTEND_URL: 'http://localhost:5173',
};

describe('origenes CORS y de tienda', () => {
  it('fuera del laboratorio conserva la lista historica', () => {
    const env = lector({ FRONTEND_URL: 'https://otra.example' });
    expect(origenesCors(env)).toEqual([
      ...ORIGENES_HISTORICOS,
      'https://otra.example',
    ]);
    expect(origenesTienda(env).has('https://shop.wetech.ar')).toBe(true);
    expect(esLaboratorioWg(lector({ APP_ENV: 'test' }))).toBe(false);
    expect(esLaboratorioWg(lector({ CHECKOUT_WG_HTTP_ACTIVO: 'true' }))).toBe(
      false,
    );
  });

  it('en laboratorio solo admite los origenes de loopback configurados', () => {
    const env = lector({
      ...LAB,
      ALLOWED_ORIGINS: ' http://127.0.0.1:5173 ,http://localhost:5173',
    });
    expect(origenesCors(env)).toEqual([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);
    const tienda = origenesTienda(env);
    expect([...tienda]).toEqual([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);
    for (const ajeno of [
      'https://shop.wetech.ar',
      'http://192.168.10.12:5173',
      'http://localhost:3000',
      'http://localhost:4173',
    ]) {
      expect(origenesCors(env)).not.toContain(ajeno);
      expect(tienda.has(ajeno)).toBe(false);
    }
  });

  it('lectura amplia del flag: TRUE o con espacios tambien es laboratorio', () => {
    expect(
      esLaboratorioWg(lector({ ...LAB, CHECKOUT_WG_HTTP_ACTIVO: ' TRUE ' })),
    ).toBe(true);
  });

  it.each([
    ['sin origenes', { FRONTEND_URL: '' }],
    ['tienda publica', { FRONTEND_URL: 'https://shop.wetech.ar' }],
    ['red local', { FRONTEND_URL: 'http://192.168.10.12:5173' }],
    ['https externo', { ALLOWED_ORIGINS: 'https://evil.example' }],
    ['sin puerto', { FRONTEND_URL: 'http://localhost' }],
    ['con ruta', { FRONTEND_URL: 'http://localhost:5173/' }],
    [
      'subdominio enganoso',
      { FRONTEND_URL: 'http://localhost.evil.example:5173' },
    ],
    ['comodin', { ALLOWED_ORIGINS: '*' }],
  ])(
    'laboratorio con %s falla al arrancar (CORS, tienda y config)',
    (_c, extra) => {
      const env = { ...LAB, ...extra };
      expect(() => origenesCors(lector(env))).toThrow(/loopback/);
      expect(() => origenesTienda(lector(env))).toThrow(/loopback/);
      expect(() => validateErpConfig(env)).toThrow(/loopback/);
    },
  );

  it('validateErpConfig acepta el laboratorio con origen de loopback', () => {
    expect(() => validateErpConfig(LAB)).not.toThrow();
  });
});
