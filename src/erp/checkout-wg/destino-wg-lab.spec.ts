import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateErpConfig } from '../erp.config';
import { DESTINO_WG_LAB, exigirDestinoWgLab } from './destino-wg-lab';

// Certificados publicos de prueba (sin claves privadas en el repo).
const CA = join(__dirname, '__fixtures__', 'ca-ensayo.crt');
const HOJA = join(__dirname, '__fixtures__', 'hoja-ensayo.crt');
const SHA_CA = new X509Certificate(readFileSync(CA)).fingerprint256;

const lab = (extra: Record<string, string> = {}) => ({
  APP_ENV: 'test',
  ERP_SOLO_LECTURA: 'true',
  CHECKOUT_WG_HTTP_ACTIVO: 'true',
  CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS: 'true',
  CHECKOUT_WG_RESERVA_UNICA_AUTORIZACION: 'lab-20261222-01',
  FRONTEND_URL: 'http://localhost:5173',
  WG_API_URL: DESTINO_WG_LAB,
  WG_CA_CERT: CA,
  WG_CA_SHA256: SHA_CA,
  ...extra,
});

describe('destino WG de laboratorio', () => {
  it('acepta solo el destino fijo con la CA de huella confirmada', () => {
    expect(() => exigirDestinoWgLab(lab())).not.toThrow();
    expect(() =>
      exigirDestinoWgLab(
        lab({ WG_API_URL: `${DESTINO_WG_LAB}/api/servicio/` }),
      ),
    ).not.toThrow();
    expect(() =>
      exigirDestinoWgLab(
        lab({ WG_CA_SHA256: SHA_CA.replace(/:/g, '').toLowerCase() }),
      ),
    ).not.toThrow();
    expect(() => validateErpConfig(lab())).not.toThrow();
  });

  it.each([
    ['otro host', { WG_API_URL: 'https://192.168.10.51:8443' }],
    ['puerto 443', { WG_API_URL: 'https://192.168.10.50' }],
    ['http', { WG_API_URL: 'http://192.168.10.50:8443' }],
    ['nombre en vez de IP', { WG_API_URL: 'https://wg.local:8443' }],
    ['ruta ajena', { WG_API_URL: `${DESTINO_WG_LAB}/otra` }],
    ['credenciales en URL', { WG_API_URL: 'https://u:p@192.168.10.50:8443' }],
    ['URL invalida', { WG_API_URL: 'nada' }],
    ['sin huella', { WG_CA_SHA256: '' }],
    ['huella distinta', { WG_CA_SHA256: 'AB'.repeat(32) }],
    ['huella truncada', { WG_CA_SHA256: SHA_CA.slice(0, 40) }],
    ['sin CA', { WG_CA_CERT: '' }],
    [
      'CA inexistente',
      { WG_CA_CERT: join(__dirname, '__fixtures__', 'no.crt') },
    ],
    [
      'certificado de servidor en lugar de CA',
      {
        WG_CA_CERT: HOJA,
        WG_CA_SHA256: new X509Certificate(readFileSync(HOJA)).fingerprint256,
      },
    ],
  ])('con reservas activas, %s impide arrancar', (_c, extra) => {
    expect(() => exigirDestinoWgLab(lab(extra))).toThrow(
      /Reservas WG de laboratorio/,
    );
    expect(() => validateErpConfig(lab(extra))).toThrow(
      /Reservas WG de laboratorio/,
    );
  });

  it('con reservas apagadas no exige nada (V3 y consultas siguen igual)', () => {
    expect(() =>
      validateErpConfig(
        lab({
          CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS: 'false',
          WG_API_URL: 'https://otro:1',
          WG_CA_SHA256: '',
        }),
      ),
    ).not.toThrow();
  });
});
