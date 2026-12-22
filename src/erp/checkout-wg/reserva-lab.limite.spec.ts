import { ConfigService } from '@nestjs/config';
import { validateErpConfig } from '../erp.config';
import { WgApiClient } from '../wg/wg-api.client';
import { crearPuertoReservaHttp } from './checkout-wg-http.module';
import {
  exigirCupoLibre,
  leerLimiteReservaLab,
  ocuparCupo,
} from './reserva-lab.limite';

const LIMITE = { autorizacion: 'lab-20261222-01' };
const ID = '11111111-2222-4333-8444-555555555555';
const intento = { id: ID, external_id: 'test-' + 'a'.repeat(32) };
const manager = (
  select: () => Promise<unknown>,
  insert: () => Promise<unknown> = () => Promise.resolve({}),
) => ({
  query: jest.fn((...args: [sql: string, params?: unknown[]]) =>
    args[0].startsWith('SELECT') ? select() : insert(),
  ),
});
const codigo = (code: string) => ({ response: { code } });

describe('limite de reserva unica: configuracion', () => {
  it('ausente = deshabilitado; formato invalido aborta', () => {
    expect(leerLimiteReservaLab(undefined)).toBeNull();
    expect(leerLimiteReservaLab('')).toBeNull();
    expect(leerLimiteReservaLab('lab-20261222-01')).toEqual(LIMITE);
    for (const malo of ['prod-1', 'lab-', 'LAB-20261222', 'lab-x;drop', 1])
      expect(() => leerLimiteReservaLab(malo)).toThrow(/lab-<id>/);
  });

  it('el arranque NG no cambia y el limite exige entorno de ensayo', () => {
    expect(() => validateErpConfig({})).not.toThrow();
    expect(() =>
      validateErpConfig({
        CHECKOUT_WG_RESERVA_UNICA_AUTORIZACION: 'lab-20261222-01',
      }),
    ).toThrow(/APP_ENV=test/);
    expect(() =>
      validateErpConfig({
        APP_ENV: 'test',
        ERP_SOLO_LECTURA: 'true',
        CHECKOUT_WG_HTTP_ACTIVO: 'true',
        CHECKOUT_WG_RESERVA_UNICA_AUTORIZACION: 'lab-20261222-01',
        FRONTEND_URL: 'http://localhost:5173',
      }),
    ).not.toThrow();
  });

  it('las reservas HTTP reales exigen el limite', () => {
    const base = {
      APP_ENV: 'test',
      CHECKOUT_WG_HTTP_ACTIVO: 'true',
      ERP_SOLO_LECTURA: 'true',
      CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS: 'true',
    };
    const sin = new ConfigService(base);
    expect(() => crearPuertoReservaHttp(sin, new WgApiClient(sin))).toThrow(
      /reserva unica/,
    );
    const con = new ConfigService({
      ...base,
      CHECKOUT_WG_RESERVA_UNICA_AUTORIZACION: 'lab-20261222-01',
    });
    expect(crearPuertoReservaHttp(con, new WgApiClient(con)).habilitado).toBe(
      true,
    );
    // Sin reservas activas el limite no habilita nada.
    const apagado = new ConfigService({
      ...base,
      CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS: 'false',
    });
    expect(
      crearPuertoReservaHttp(apagado, new WgApiClient(apagado)).habilitado,
    ).toBe(false);
  });
});

describe('limite de reserva unica: cupo', () => {
  it('ocupa el cupo libre con autorizacion, intento y externalId', async () => {
    const m = manager(() => Promise.resolve([]));
    await ocuparCupo(m, LIMITE, intento, 1000);
    expect(m.query.mock.calls[0][0]).not.toMatch(/FOR UPDATE/);
    expect(m.query.mock.calls[1][1]).toEqual([
      LIMITE.autorizacion,
      ID,
      intento.external_id,
      '1000',
    ]);
  });

  it('el mismo intento no vuelve a insertar; otro queda bloqueado', async () => {
    const mismo = manager(() => Promise.resolve([{ intento_id: ID }]));
    await ocuparCupo(mismo, LIMITE, intento, 1);
    expect(mismo.query).toHaveBeenCalledTimes(1);
    const otro = manager(() =>
      Promise.resolve([{ intento_id: ID.replace('1', '9') }]),
    );
    await expect(ocuparCupo(otro, LIMITE, intento, 1)).rejects.toMatchObject(
      codigo('RESERVA_LAB_LIMITE_ALCANZADO'),
    );
    await expect(exigirCupoLibre(otro, LIMITE, ID)).rejects.toMatchObject(
      codigo('RESERVA_LAB_LIMITE_ALCANZADO'),
    );
  });

  it.each([
    [
      'carrera perdida (UNIQUE)',
      'ER_DUP_ENTRY',
      'RESERVA_LAB_LIMITE_ALCANZADO',
    ],
    ['deadlock', 'ER_LOCK_DEADLOCK', 'RESERVA_LAB_NO_VERIFICABLE'],
    [
      'sin permiso',
      'ER_TABLEACCESS_DENIED_ERROR',
      'RESERVA_LAB_NO_VERIFICABLE',
    ],
  ])('INSERT con %s -> %s', async (_caso, driver, esperado) => {
    const m = manager(
      () => Promise.resolve([]),
      () => Promise.reject(Object.assign(Error('x'), { code: driver })),
    );
    await expect(ocuparCupo(m, LIMITE, intento, 1)).rejects.toMatchObject(
      codigo(esperado),
    );
  });

  it.each([
    ['tabla ausente', () => Promise.reject(Error('no table'))],
    ['respuesta no lista', () => Promise.resolve({ ahora: '1' })],
    [
      'dos filas',
      () => Promise.resolve([{ intento_id: ID }, { intento_id: ID }]),
    ],
    ['fila sin id valido', () => Promise.resolve([{ ahora: '1' }])],
  ])('falla cerrado ante %s', async (_caso, select) => {
    await expect(
      ocuparCupo(manager(select), LIMITE, intento, 1),
    ).rejects.toMatchObject(codigo('RESERVA_LAB_NO_VERIFICABLE'));
    await expect(
      exigirCupoLibre(manager(select), LIMITE, ID),
    ).rejects.toMatchObject(codigo('RESERVA_LAB_NO_VERIFICABLE'));
  });
});
