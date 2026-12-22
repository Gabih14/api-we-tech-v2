import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArgumentsHost } from '@nestjs/common';
import { HttpErrorFilter } from '../../common/filters/http-exception.filter';
import {
  CODIGOS_ERROR_CHECKOUT_WG,
  errorCheckoutWg,
} from './checkout-wg.errores';
import { ReservaWgHttp } from './reserva-wg-http.adapter';
import type { AltaPedidoWg } from '../wg/wg-contracts';

type CuerpoHttp = { code?: string; details?: unknown; [k: string]: unknown };
const filtrar = (error: unknown) => {
  const json = jest.fn<void, [CuerpoHttp]>();
  const status = jest.fn<{ json: typeof json }, [number]>(() => ({ json }));
  new HttpErrorFilter().catch(error, {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ url: '/checkout-wg/v1/intentos' }),
    }),
  } as unknown as ArgumentsHost);
  return { status: status.mock.calls[0][0], body: json.mock.calls[0][0] };
};

describe('catalogo de errores V4', () => {
  it.each(CODIGOS_ERROR_CHECKOUT_WG)(
    '%s sale por HTTP con code, retryable y estado estables',
    (code) => {
      const error = errorCheckoutWg(code, { intentoId: 'id-ficticio' });
      const r = filtrar(error);
      expect(r.status).toBe(error.getStatus());
      expect(r.body).toMatchObject({
        code,
        details: { intentoId: 'id-ficticio' },
      });
      expect(typeof r.body.retryable).toBe('boolean');
      expect(typeof r.body.message).toBe('string');
      expect(r.body.code).not.toBe('ERR_INTERNAL');
    },
  );

  it('sin details no agrega campos', () => {
    expect(
      filtrar(errorCheckoutWg('TRANSICION_NO_PERMITIDA')).body.details,
    ).toBeUndefined();
  });

  it('las rutas V4 no lanzan excepciones HTTP sin codigo', () => {
    for (const archivo of [
      'checkout-wg-intento.service.ts',
      'checkout-wg-reserva.service.ts',
      'checkout-wg-http.service.ts',
      'reserva-wg-http.adapter.ts',
    ]) {
      const fuente = readFileSync(join(__dirname, archivo), 'utf8');
      expect([archivo, /new \w+Exception\(/.test(fuente)]).toEqual([
        archivo,
        false,
      ]);
    }
  });
});

describe('adaptador HTTP: rechazos con codigo propio, no confundibles con sesion', () => {
  const alta = {
    origen: 'tienda',
    externalId: 'test-' + 'a'.repeat(32),
    reservar: true,
  } as AltaPedidoWg;
  const cliente = (yo: unknown) => ({
    identidad: jest.fn().mockResolvedValue(yo),
    consultarPedido: jest.fn(),
    crearPedido: jest.fn(),
  });

  it('deshabilitado -> WG_RESERVA_NO_AUTORIZADA sin llamar a WG', async () => {
    const c = cliente({});
    await expect(new ReservaWgHttp(c).autorizar(alta)).rejects.toMatchObject({
      response: { code: 'WG_RESERVA_NO_AUTORIZADA' },
    });
    expect(c.identidad).not.toHaveBeenCalled();
  });

  it.each([
    { nombre: 'tienda', origen: 'tienda', permisos: ['pedidos'] },
    {
      nombre: 'tienda-prueba',
      origen: 'tienda',
      empresa: 'principal',
      permisos: ['catalogo', 'pedidos'],
    },
  ])('/yo distinto de PRUEBA -> WG_IDENTIDAD_NO_VERIFICADA: %j', async (yo) => {
    const c = cliente(yo);
    const adapter = new ReservaWgHttp(c, true);
    for (const op of [
      () => adapter.reservar(alta),
      () => adapter.consultar(alta.externalId),
    ])
      await expect(op()).rejects.toMatchObject({
        response: { code: 'WG_IDENTIDAD_NO_VERIFICADA' },
      });
    expect(c.crearPedido).not.toHaveBeenCalled();
    expect(c.consultarPedido).not.toHaveBeenCalled();
  });

  it('externalId no de prueba -> WG_CONSULTA_NO_AUTORIZADA', async () => {
    const c = cliente({});
    await expect(
      new ReservaWgHttp(c, true).consultar('prod-123'),
    ).rejects.toMatchObject({
      response: { code: 'WG_CONSULTA_NO_AUTORIZADA' },
    });
    expect(c.identidad).not.toHaveBeenCalled();
  });
});
