jest.mock('uuid', () => ({ v4: () => 'test-only' }));
import { BadRequestException, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { createHmac } from 'node:crypto';
import { ApiTokenGuard } from '../common/guards/api-token.guard';
import { PedidoController } from '../pedido/pedido.controller';
import { PedidoService } from '../pedido/pedido.service';
import { PedidoHistoricoController } from '../pedido/pedido-historico.controller';
import { MapsController } from '../maps/maps.controller';
import { MapsService } from '../maps/maps.service';
import { TiendaController } from './tienda.controller';
import { TiendaContextService } from './tienda-context.service';
import { TiendaGuard } from './tienda.guard';
import { CuponController } from '../cupon/cupon.controller';
import { CuponService } from '../cupon/cupon.service';

describe('V1 HTTP: contexto real, sin MySQL ni proveedores externos', () => {
  let app: INestApplication;
  const secret = 'synthetic-test-secret-not-a-real-credential';
  const config = new ConfigService({
    APP_ENV: 'test',
    TIENDA_CONTEXTO_SECRET: secret,
    API_TOKEN: 'exposed-general',
    READ_API_TOKEN: 'exposed-read',
    DASHBOARD_API_TOKEN: 'private-dashboard',
    WRITE_API_TOKEN: 'private-write',
  });
  const rows = new Map<string, any>();
  const findOne = jest.fn(async ({ where }) => {
    const row = rows.get(where.external_id);
    return row?.consumidor_hash === where.consumidor_hash ? row : null;
  });
  const scopedService = Object.assign(Object.create(PedidoService.prototype), {
    pedidoRepo: { findOne },
  });
  const crear = jest.fn(async (_dto, owner) => {
    const row = {
      id: rows.size + 1,
      external_id: 'test-' + rows.size,
      consumidor_hash: owner,
      estado: 'PENDIENTE',
      erp_camino: 'NG',
      cliente_cuit: 'synthetic-private',
      cliente_email: 'private@example.invalid',
      cliente_direccion: 'private address',
      observaciones: 'private notes',
      total: '100.00',
    };
    rows.set(row.external_id, row);
    return { pedido: row, naveUrl: 'https://payment.example.invalid/test' };
  });
  const maps = jest.fn(async () => ({ distance: 10 }));
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        TiendaController,
        PedidoController,
        PedidoHistoricoController,
        MapsController,
        CuponController,
      ],
      providers: [
        TiendaContextService,
        TiendaGuard,
        { provide: ConfigService, useValue: config },
        {
          provide: PedidoService,
          useValue: {
            crear,
            encontrarPropio: scopedService.encontrarPropio.bind(scopedService),
            listarParaDashboard: async () => ({ items: [], total: 0 }),
          },
        },
        { provide: MapsService, useValue: { getDistanceToDestination: maps } },
        {
          provide: CuponService,
          useValue: {
            buscarPorId: async () => ({
              id: 'TEST',
              descripcion: 'Test',
              activo: true,
              cuitHabilitado: 'private',
              usos: [{ pedidoId: 123 }],
              max_usos: 1,
            }),
            validarUsoCupon: async () => {
              throw new BadRequestException({
                code: 'COUPON_ALREADY_USED',
                message: 'Cupon utilizado',
                details: { pedidoId: 123, cuit: 'private' },
              });
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalGuards(new ApiTokenGuard(app.get(Reflector), config));
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    rows.clear();
    jest.clearAllMocks();
  });
  const origin = 'http://localhost:5173';
  async function context() {
    const res = await request(app.getHttpServer())
      .post('/tienda/contexto')
      .set('Origin', origin)
      .send({})
      .expect(201);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    return { cookie, csrf: res.body.csrfToken, res };
  }
  async function create(ctx: Awaited<ReturnType<typeof context>>) {
    return request(app.getHttpServer())
      .post('/pedido')
      .set('Origin', origin)
      .set('Cookie', ctx.cookie)
      .set('X-Tienda-CSRF', ctx.csrf)
      .send({ consumidor_hash: 'forged', productos: [] })
      .expect(201);
  }
  it('emite cookie HttpOnly SameSite sin identidad ni secreto en el cuerpo', async () => {
    const ctx = await context();
    expect(ctx.res.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(ctx.res.headers['set-cookie'][0]).toContain('SameSite=Lax');
    expect(Object.keys(ctx.res.body).sort()).toEqual([
      'csrfToken',
      'expiresAt',
    ]);
    expect(ctx.res.headers['cache-control']).toBe('no-store');
  });
  it.each([undefined, 'https://attacker.invalid', 'null'])(
    'no emite contexto para origen %s',
    async (origin) => {
      const req = request(app.getHttpServer()).post('/tienda/contexto');
      if (origin) req.set('Origin', origin);
      await req.send({}).expect(403);
    },
  );
  it('falla cerrado sin secreto independiente', async () => {
    config.set('TIENDA_CONTEXTO_SECRET', 'exposed-general');
    try {
      await request(app.getHttpServer())
        .post('/tienda/contexto')
        .set('Origin', origin)
        .send({})
        .expect(503);
    } finally {
      config.set('TIENDA_CONTEXTO_SECRET', secret);
    }
  });
  it.each([
    undefined,
    'Bearer exposed-general',
    'Bearer exposed-read',
    'Bearer clerk-session',
  ])('un bearer no sustituye al contexto: %s', async (token) => {
    const req = request(app.getHttpServer()).get('/pedido/test-known');
    if (token) req.set('Authorization', token);
    await req.expect(401);
    expect(findOne).not.toHaveBeenCalled();
  });
  it('contexto propio accede; otro contexto, CUIT o id conocido no conceden acceso', async () => {
    const a = await context(),
      b = await context();
    const result = await create(a);
    const id = result.body.pedido.external_id;
    expect(crear.mock.calls[0][1]).toMatch(/^[a-f0-9]{64}$/);
    expect(crear.mock.calls[0][1]).not.toBe('forged');
    const own = await request(app.getHttpServer())
      .get('/pedido/' + id)
      .set('Cookie', a.cookie)
      .expect(200);
    for (const key of [
      'consumidor_hash',
      'cliente_cuit',
      'cliente_email',
      'cliente_direccion',
      'observaciones',
      'erp_camino',
    ]) {
      expect(own.body).not.toHaveProperty(key);
      expect(result.body.pedido).not.toHaveProperty(key);
    }
    await request(app.getHttpServer())
      .get('/pedido/' + id + '?cuit=synthetic-private')
      .set('Cookie', b.cookie)
      .set('X-User-Id', 'owner')
      .expect(404);
    expect(findOne).toHaveBeenLastCalledWith({
      where: { external_id: id, consumidor_hash: expect.any(String) },
      relations: ['productos'],
    });
    const again = await request(app.getHttpServer())
      .post('/tienda/contexto')
      .set('Origin', origin)
      .set('Cookie', a.cookie)
      .send({})
      .expect(201);
    expect(again.body.csrfToken).toBe(a.csrf);
  });
  it('pedidos anteriores sin propietario no se reclaman por su identificador', async () => {
    rows.set('legacy', { external_id: 'legacy', consumidor_hash: null });
    const ctx = await context();
    await request(app.getHttpServer())
      .get('/pedido/legacy')
      .set('Cookie', ctx.cookie)
      .expect(404);
  });
  it('no ejecuta compras ni Maps sin CSRF o con otro origen', async () => {
    const ctx = await context();
    for (const route of ['/pedido', '/maps/distance']) {
      await request(app.getHttpServer())
        .post(route)
        .set('Origin', origin)
        .set('Cookie', ctx.cookie)
        .send({})
        .expect(403);
      await request(app.getHttpServer())
        .post(route)
        .set('Origin', 'https://attacker.invalid')
        .set('Cookie', ctx.cookie)
        .set('X-Tienda-CSRF', ctx.csrf)
        .send({})
        .expect(403);
    }
    expect(crear).not.toHaveBeenCalled();
    expect(maps).not.toHaveBeenCalled();
    await request(app.getHttpServer())
      .post('/maps/distance')
      .set('Origin', origin)
      .set('Cookie', ctx.cookie)
      .set('X-Tienda-CSRF', ctx.csrf)
      .send({ address: 'test street', city: 'test city' })
      .expect(201);
    expect(maps).toHaveBeenCalledTimes(1);
  });
  it('CSRF de otro contexto no habilita compras', async () => {
    const a = await context(),
      b = await context();
    await request(app.getHttpServer())
      .post('/pedido')
      .set('Origin', origin)
      .set('Cookie', a.cookie)
      .set('X-Tienda-CSRF', b.csrf)
      .send({})
      .expect(403);
    expect(crear).not.toHaveBeenCalled();
  });
  it('cupones no exponen CUIT ni usos y el browser no registra su consumo', async () => {
    const ctx = await context();
    await request(app.getHttpServer()).get('/cupones/TEST').expect(401);
    const res = await request(app.getHttpServer())
      .get('/cupones/TEST')
      .set('Cookie', ctx.cookie)
      .expect(200);
    expect(res.body).toEqual({ id: 'TEST', descripcion: 'Test', activo: true });
    const rejected = await request(app.getHttpServer())
      .post('/cupones/validar')
      .set('Origin', origin)
      .set('Cookie', ctx.cookie)
      .set('X-Tienda-CSRF', ctx.csrf)
      .send({ cupon_id: 'TEST', cuit: '20432802281' })
      .expect(400);
    expect(rejected.body.code).toBe('COUPON_ALREADY_USED');
    expect(rejected.body).not.toHaveProperty('details');
    await request(app.getHttpServer())
      .post('/cupones/usar')
      .set('Origin', origin)
      .set('Cookie', ctx.cookie)
      .set('X-Tienda-CSRF', ctx.csrf)
      .send({})
      .expect(401);
  });
  it('rechaza cookies adulteradas, duplicadas y vencidas', async () => {
    const ctx = await context();
    const payload = Buffer.from(
      JSON.stringify({ v: 1, sid: 'a'.repeat(64), exp: Date.now() - 1 }),
    ).toString('base64url');
    const signedExpired =
      'wetech_context_test=' +
      payload +
      '.' +
      createHmac('sha256', secret)
        .update('context:' + payload)
        .digest('hex');
    for (const cookie of [
      ctx.cookie + 'x',
      ctx.cookie + '; ' + ctx.cookie,
      signedExpired,
    ]) {
      await request(app.getHttpServer())
        .get('/pedido/test-known')
        .set('Cookie', cookie)
        .expect(401);
    }
    expect(findOne).not.toHaveBeenCalled();
  });
  it('API/READ publicados no habilitan administracion; dashboard independiente si', async () => {
    for (const token of ['exposed-general', 'exposed-read', 'clerk-session']) {
      await request(app.getHttpServer())
        .get('/pedido')
        .set('Authorization', 'Bearer ' + token)
        .expect(401);
    }
    await request(app.getHttpServer())
      .get('/pedido')
      .set('Authorization', 'Bearer private-dashboard')
      .expect(200);
    await request(app.getHttpServer())
      .get('/pedido/test-known/erp-historico')
      .set('Authorization', 'Bearer private-dashboard')
      .expect(403);
  });
  it('configuracion produccion emite exclusivamente cookie Secure host-only', async () => {
    config.set('APP_ENV', 'production');
    config.set('FRONTEND_URL', origin);
    try {
      const ctx = await context();
      expect(ctx.cookie).toMatch(/^__Host-wetech_context=/);
      expect(ctx.res.headers['set-cookie'][0]).toContain('Secure');
      expect(ctx.res.headers['set-cookie'][0]).not.toContain('Domain=');
    } finally {
      config.set('APP_ENV', 'test');
    }
  });
  it('un cambio de clave invalida contextos anteriores sin reasignar sus pedidos', async () => {
    const ctx = await context();
    config.set('TIENDA_CONTEXTO_SECRET', secret + '-replacement');
    try {
      await request(app.getHttpServer()).get('/pedido/test-known').set('Cookie', ctx.cookie).expect(401);
      expect(findOne).not.toHaveBeenCalled();
    } finally { config.set('TIENDA_CONTEXTO_SECRET', secret); }
  });
});
