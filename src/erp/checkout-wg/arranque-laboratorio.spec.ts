import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import type { Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiTokenGuard } from '../../common/guards/api-token.guard';
import { HttpErrorFilter } from '../../common/filters/http-exception.filter';
import { origenesCors } from '../../common/origenes-permitidos';
import { TiendaModule } from '../../tienda/tienda.module';
import { CheckoutWgV3Service } from '../checkout-wg-v3/checkout-wg-v3.service';
import { validateErpConfig } from '../erp.config';
import {
  escriturasErpBloqueadas,
  exigirComprasHabilitadas,
} from '../erp-write-policy';
import { ErpOutboxWorker } from '../outbox/erp-outbox.worker';
import { WgApiClient } from '../wg/wg-api.client';
import { CheckoutWgHttpController } from './checkout-wg-http.controller';
import { crearPuertoReservaHttp } from './checkout-wg-http.module';
import { CheckoutWgHttpService } from './checkout-wg-http.service';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgReservaService } from './checkout-wg-reserva.service';
import { fuenteEnMemoria } from './ensayo/fuente-memoria';
import { leerLimiteReservaLab } from './reserva-lab.limite';
import { ReservaWgPort } from './reserva-wg.port';

/** Valores reales del perfil versionado; los <privados> se sustituyen por sinteticos. */
function perfilEnsayo(): Record<string, string> {
  const texto = readFileSync(
    join(__dirname, '../../../scripts/wg-ensayo-local/ensayo.env.example'),
    'utf8',
  );
  const env: Record<string, string> = {};
  for (const linea of texto.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(linea.trim());
    if (m) env[m[1]] = m[2].trim();
  }
  for (const [k, v] of Object.entries(env))
    if (v.includes('<'))
      env[k] = `sintetico-${k.toLowerCase()}-0123456789abcdef`;
  return env;
}

describe('arranque del laboratorio con el perfil ensayo.env.example (V4 cerrado)', () => {
  const env = perfilEnsayo();
  const previo = { ...process.env };
  const db = fuenteEnMemoria();
  const config = new ConfigService(env);
  const cliente = new WgApiClient(config);
  const trafico = [
    'identidad',
    'crearPedido',
    'consultarPedido',
    'leerItems',
  ].map((m) => jest.spyOn(cliente, m as 'identidad'));
  const cotizaciones = {
    exigirVigente: jest.fn(),
    quote: jest.fn(),
  };
  let app: INestApplication;
  const origin = 'http://localhost:5173';

  beforeAll(async () => {
    for (const [k, v] of Object.entries(env)) process.env[k] = v;
    const puerto = crearPuertoReservaHttp(config, cliente);
    const module = await Test.createTestingModule({
      imports: [TiendaModule],
      controllers: [CheckoutWgHttpController],
      providers: [
        CheckoutWgHttpService,
        { provide: ConfigService, useValue: config },
        { provide: CheckoutWgV3Service, useValue: cotizaciones },
        { provide: ReservaWgPort, useValue: puerto },
        {
          provide: CheckoutWgIntentoService,
          useFactory: () =>
            new CheckoutWgIntentoService(
              db.back,
              leerLimiteReservaLab(env.CHECKOUT_WG_RESERVA_UNICA_AUTORIZACION),
            ),
        },
        {
          provide: CheckoutWgReservaService,
          inject: [
            CheckoutWgV3Service,
            CheckoutWgIntentoService,
            ReservaWgPort,
          ],
          useFactory: (
            c: CheckoutWgV3Service,
            i: CheckoutWgIntentoService,
            p: ReservaWgPort,
          ) => new CheckoutWgReservaService(c, i, p),
        },
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(config)
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new HttpErrorFilter());
    app.useGlobalGuards(new ApiTokenGuard(app.get(Reflector), config));
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    process.env = previo;
  });

  it('el perfil pasa la validacion de arranque y deja el entorno de ensayo', () => {
    expect(() => validateErpConfig(env)).not.toThrow();
    expect(env).toMatchObject({
      APP_ENV: 'test',
      PORT: '3100',
      BACK_DB_HOST: '127.0.0.1',
      BACK_DB_PORT: '3309',
      BACK_DB_NAME: 'we_tech_back_pruebas_191',
      ERP_SOLO_LECTURA: 'true',
      WG_API_ACTIVA: 'false',
      WG_DESPACHO_ACTIVO: 'false',
      WG_PAUSA: 'true',
      CHECKOUT_WG_HTTP_ACTIVO: 'true',
      CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS: 'false',
      WG_API_URL: 'https://192.168.10.50:8443',
    });
    // Ninguna base 3306/3308 ni usuario root.
    expect(['3306', '3308']).not.toContain(env.DB_PORT);
    expect([env.DB_USERNAME, env.BACK_DB_USERNAME]).not.toContain('root');
  });

  it('proveedores externos neutralizados', () => {
    for (const k of [
      'NAVE_AUTH_URL',
      'NAVE_PAYMENT_URL',
      'CLIENT_SECRET',
      'NAVE_WEBHOOK_TOKEN',
      'TELEGRAM_BOT_TOKEN',
      'WHATSAPP_API_KEY',
      'DELIVERY_WHATSAPP_API_KEY',
      'SMTP_USER',
      'SMTP_PASS',
      'GOOGLE_API_KEY',
    ])
      expect(env[k]).toBe('');
    expect(env.SMTP_HOST).toBe('127.0.0.1');
  });

  it('CORS y tienda solo aceptan el origen de laboratorio', () => {
    expect(origenesCors((k) => env[k])).toEqual([origin]);
  });

  it('cron NG, compras NG y worker de outbox quedan cerrados', async () => {
    expect(escriturasErpBloqueadas()).toBe(true);
    expect(() => exigirComprasHabilitadas()).toThrow();
    const tocado = jest.fn();
    const espia = new Proxy(
      {},
      {
        get: (_t, p) => {
          tocado(p);
          return jest.fn();
        },
      },
    );
    const worker = new ErpOutboxWorker(espia as never, espia as never, config);
    await worker.ejecutar();
    expect(tocado).not.toHaveBeenCalled();
  });

  it('POST de intento responde 503 sin crear intento, pedido ni cupo y sin trafico WG', async () => {
    const r = await request(app.getHttpServer() as Server)
      .post('/tienda/contexto')
      .set('Origin', origin)
      .expect(201);
    const cookie = (r.headers['set-cookie'] as unknown as string[])[0].split(
      ';',
    )[0];
    const csrf = (r.body as { csrfToken: string }).csrfToken;

    const res = await request(app.getHttpServer() as Server)
      .post('/checkout-wg/v1/intentos')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Tienda-CSRF', csrf)
      .set('Idempotency-Key', 'arranque-lab-0001')
      .send({ cotizacionId: 'x', solicitud: {} })
      .expect(503);
    expect(res.body).toMatchObject({
      code: 'COMPRA_WG_DESHABILITADA',
      retryable: false,
    });
    await request(app.getHttpServer() as Server)
      .post('/checkout-wg/v1/intentos/no-existe/conciliar-reserva')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-Tienda-CSRF', csrf)
      .expect(503);

    expect(db.rows()).toEqual([]);
    expect(db.pedidos()).toEqual([]);
    expect(db.cupos()).toEqual([]);
    expect(cotizaciones.exigirVigente).not.toHaveBeenCalled();
    for (const s of trafico) expect(s).not.toHaveBeenCalled();
  });

  it('un origen ajeno no obtiene contexto de tienda', async () => {
    for (const ajeno of ['https://shop.wetech.ar', 'http://192.168.10.12:5173'])
      await request(app.getHttpServer() as Server)
        .post('/tienda/contexto')
        .set('Origin', ajeno)
        .expect(403);
  });
});
