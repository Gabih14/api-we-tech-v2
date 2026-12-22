import { INestApplication, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import type { Server } from 'node:http';
import { ApiTokenGuard } from '../../common/guards/api-token.guard';
import { TiendaModule } from '../../tienda/tienda.module';
import { CheckoutWgHttpController } from './checkout-wg-http.controller';
import { CheckoutWgHttpService } from './checkout-wg-http.service';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgReservaService } from './checkout-wg-reserva.service';
import {
  CheckoutWgHttpModule,
  crearPuertoReservaHttp,
} from './checkout-wg-http.module';
import { WgApiClient } from '../wg/wg-api.client';
import { validateErpConfig } from '../erp.config';

describe('HTTP WG: guard y contexto reales, persistencia y reserva simuladas', () => {
  let app: INestApplication;
  const values = {
    APP_ENV: 'test',
    CHECKOUT_WG_HTTP_ACTIVO: 'true',
    ERP_SOLO_LECTURA: 'true',
    TIENDA_CONTEXTO_SECRET: 'synthetic-secret-for-http-checkout-tests-only',
    READ_API_TOKEN: 'synthetic-read',
    // Laboratorio: CORS/tienda exigen origenes de loopback declarados.
    FRONTEND_URL: 'http://localhost:5173',
  };
  const config = new ConfigService(values);
  it('publicar rutas no habilita reservas ni inicia trafico WG', () => {
    const cliente = new WgApiClient(config);
    const identidad = jest.spyOn(cliente, 'identidad');
    expect(crearPuertoReservaHttp(config, cliente).habilitado).toBe(false);
    expect(identidad).not.toHaveBeenCalled();
  });
  it.each([{ APP_ENV: 'production' }, { CHECKOUT_WG_HTTP_ACTIVO: 'false' }])(
    'el doble flag no permite omitir la barrera de ensayo: %j',
    (extra) => {
      const settings = new ConfigService({
        ...values,
        CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS: 'true',
        ...extra,
      });
      expect(() =>
        crearPuertoReservaHttp(settings, new WgApiClient(settings)),
      ).toThrow();
    },
  );
  it('prepara la inyeccion real exclusivamente bajo autorizacion explicita, sin ejecutar consultas', () => {
    const settings = new ConfigService({
      ...values,
      CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS: 'true',
      CHECKOUT_WG_RESERVA_UNICA_AUTORIZACION: 'lab-20261222-01',
    });
    const cliente = new WgApiClient(settings);
    const identidad = jest.spyOn(cliente, 'identidad');
    expect(crearPuertoReservaHttp(settings, cliente).habilitado).toBe(true);
    expect(identidad).not.toHaveBeenCalled();
  });
  const owners = new Map<string, string>();
  const state = (id: string) => ({
    intentoId: id,
    externalId: 'test-ficticio',
    estado: 'RESERVADO',
    totalCentavos: '10001',
    compraHabilitada: false,
    puedeCobrar: false,
  });
  const own = (id: string, owner: string) => {
    if (owners.get(id) !== owner) throw new NotFoundException();
  };
  const reservas = {
    confirmar: jest.fn((owner: string, clave: string) => {
      owners.set(clave, owner);
      return Promise.resolve(state(clave));
    }),
    consultar: jest.fn((owner: string, id: string) => {
      own(id, owner);
      return Promise.resolve(state(id));
    }),
    conciliar: jest.fn((owner: string, id: string) => {
      own(id, owner);
      return Promise.resolve(state(id));
    }),
  };
  const intentos = {
    materializarPedido: jest.fn((id: string, owner: string) => {
      own(id, owner);
      return Promise.resolve({ pedidoId: 1 });
    }),
    consultar: jest.fn((id: string, owner: string) => {
      own(id, owner);
      return Promise.resolve({ pedidoId: 1 });
    }),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [TiendaModule],
      controllers: [CheckoutWgHttpController],
      providers: [
        CheckoutWgHttpService,
        { provide: ConfigService, useValue: config },
        { provide: CheckoutWgReservaService, useValue: reservas },
        { provide: CheckoutWgIntentoService, useValue: intentos },
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(config)
      .compile();
    app = module.createNestApplication();
    app.useGlobalGuards(new ApiTokenGuard(app.get(Reflector), config));
    await app.init();
  });
  afterAll(async () => app?.close());
  const origin = 'http://localhost:5173';
  async function context() {
    const r = await request(app.getHttpServer() as Server)
      .post('/tienda/contexto')
      .set('Origin', origin)
      .expect(201);
    return {
      cookie: (r.headers['set-cookie'] as unknown as string[])[0].split(';')[0],
      csrf: (r.body as { csrfToken: string }).csrfToken,
    };
  }
  it('anonimo y token READ publico no sustituyen el contexto', async () => {
    await request(app.getHttpServer() as Server)
      .get('/checkout-wg/v1/intentos/x')
      .expect(401);
    await request(app.getHttpServer() as Server)
      .get('/checkout-wg/v1/intentos/x')
      .set('Authorization', 'Bearer synthetic-read')
      .expect(401);
  });
  it('exige CSRF y origen autorizado antes de ejecutar el servicio', async () => {
    const ctx = await context();
    await request(app.getHttpServer() as Server)
      .post('/checkout-wg/v1/intentos')
      .set('Cookie', ctx.cookie)
      .set('Origin', origin)
      .send({})
      .expect(403);
    await request(app.getHttpServer() as Server)
      .post('/checkout-wg/v1/intentos')
      .set('Cookie', ctx.cookie)
      .set('Origin', 'https://foreign.invalid')
      .set('X-Tienda-CSRF', ctx.csrf)
      .send({})
      .expect(403);
  });
  it('propaga solo el propietario verificado y no permite consultar/conciliar al ajeno', async () => {
    const ctx = await context(),
      ajeno = await context();
    const r = await request(app.getHttpServer() as Server)
      .post('/checkout-wg/v1/intentos')
      .set('Cookie', ctx.cookie)
      .set('Origin', origin)
      .set('X-Tienda-CSRF', ctx.csrf)
      .set('Idempotency-Key', 'intento-http-ficticio')
      .send({ propietario: 'falso' })
      .expect(201);
    expect(r.body).toMatchObject({
      pedidoId: 1,
      totalCentavos: '10001',
      puedeCobrar: false,
    });
    expect(reservas.confirmar.mock.calls.at(-1)?.[0]).not.toBe('falso');
    await request(app.getHttpServer() as Server)
      .get('/checkout-wg/v1/intentos/intento-http-ficticio')
      .set('Cookie', ctx.cookie)
      .expect(200)
      .expect('Cache-Control', 'no-store');
    await request(app.getHttpServer() as Server)
      .get('/checkout-wg/v1/intentos/intento-http-ficticio')
      .set('Cookie', ajeno.cookie)
      .expect(404);
    await request(app.getHttpServer() as Server)
      .post('/checkout-wg/v1/intentos/intento-http-ficticio/conciliar-reserva')
      .set('Cookie', ajeno.cookie)
      .set('Origin', origin)
      .set('X-Tienda-CSRF', ajeno.csrf)
      .expect(404);
  });
  it('GET no intenta crear un pedido', async () => {
    intentos.materializarPedido.mockClear();
    const ctx = await context();
    await request(app.getHttpServer() as Server)
      .get('/checkout-wg/v1/intentos/no-existe')
      .set('Cookie', ctx.cookie)
      .expect(404);
    expect(intentos.materializarPedido).not.toHaveBeenCalled();
  });
  it('produccion queda bloqueada aun con flag explicito y mantiene bloqueo WG_API_ACTIVA', () => {
    expect(() =>
      validateErpConfig({ ...values, APP_ENV: 'production' }),
    ).toThrow('APP_ENV=test');
    expect(() => validateErpConfig({ ...values, WG_API_ACTIVA: true })).toThrow(
      'no esta implementado',
    );
    const anterior = process.env.CHECKOUT_WG_HTTP_ACTIVO;
    delete process.env.CHECKOUT_WG_HTTP_ACTIVO;
    expect(CheckoutWgHttpModule.register().controllers).toBeUndefined();
    if (anterior !== undefined) process.env.CHECKOUT_WG_HTTP_ACTIVO = anterior;
  });
});
