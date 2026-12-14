import { ForbiddenException, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { PedidoHistoricoController } from './pedido-historico.controller';
import { PedidoHistoricoService } from './pedido-historico.service';

describe('Historico HTTP cerrado hasta disponer de autorizacion administrativa', () => {
  let app: INestApplication;
  const consultar = jest.fn();
  const config = new ConfigService({
    READ_API_TOKEN: 'test-public-vite-read',
    API_TOKEN: 'test-general',
    DASHBOARD_API_TOKEN: 'test-dashboard',
    WRITE_API_TOKEN: 'test-write',
    NAVE_WEBHOOK_TOKEN: 'test-nave',
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PedidoHistoricoController],
      providers: [
        { provide: ConfigService, useValue: config },
        { provide: PedidoHistoricoService, useValue: { consultar } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => expect(consultar).not.toHaveBeenCalled());
  afterAll(async () => app.close());

  it.each([
    ['anonima', undefined],
    ['token incorrecto', 'Bearer test-invalid'],
    ['token general', 'Bearer test-general'],
    ['token de escritura', 'Bearer test-write'],
    ['token NAVE', 'Bearer test-nave'],
    [
      'sesion de cliente sin permiso administrativo',
      'Bearer test-customer-session',
    ],
    ['formato invalido', 'test-public-vite-read'],
  ])('rechaza %s antes de consultar datos', async (_caso, authorization) => {
    const req = request(app.getHttpServer()).get(
      '/pedido/test-known/erp-historico',
    );
    if (authorization) req.set('Authorization', authorization);
    await req.expect(401);
  });

  it('rechaza el token publicado por Vite con un error sin datos del pedido', async () => {
    const response = await request(app.getHttpServer())
      .get('/pedido/test-known-other-customer/erp-historico')
      .set('Authorization', 'Bearer test-public-vite-read')
      .expect(401);
    expect(response.body).not.toHaveProperty('pedido');

  });

  it('no revela existencia ni titularidad al cambiar un identificador conocido', async () => {
    const responses: request.Response[] = [];
    for (const id of ['test-own', 'test-other-customer', 'test-nonexistent']) {
      responses.push(
        await request(app.getHttpServer())
          .get(`/pedido/${id}/erp-historico`)
          .set('Authorization', 'Bearer test-public-vite-read')
          .set('X-User-Id', 'test-owner')
          .set('X-Role', 'admin')
          .expect(401),
      );
    }
    expect(responses[1].body).toEqual(responses[0].body);
    expect(responses[2].body).toEqual(responses[0].body);
  });

  it('no habilita acceso si dashboard y lectura comparten el mismo token', async () => {
    const anterior = config.get<string>('DASHBOARD_API_TOKEN');
    config.set('DASHBOARD_API_TOKEN', 'test-public-vite-read');
    try {
      await request(app.getHttpServer())
        .get('/pedido/test-known/erp-historico')
        .set('Authorization', 'Bearer test-public-vite-read')
        .expect(401);
    } finally {
      config.set('DASHBOARD_API_TOKEN', anterior);
    }
  });

  it('mantiene cerrado el historico para la credencial administrativa independiente', async () => {
    const res = await request(app.getHttpServer()).get('/pedido/test-known/erp-historico')
      .set('Authorization', 'Bearer test-dashboard').expect(403);
    expect(res.body.code).toBe('ERR_HISTORICO_DESHABILITADO');
  });

  it('el handler tampoco delega si se invoca directamente', () => {
    expect(() => new PedidoHistoricoController().consultar()).toThrow(
      ForbiddenException,
    );
  });
});
