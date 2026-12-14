import { TiendaController } from '../tienda/tienda.controller';
import { TiendaContextService } from '../tienda/tienda-context.service';
jest.mock('uuid', () => ({ v4: () => 'test-release' }));
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request = require('supertest');
import { ApiTokenGuard } from '../common/guards/api-token.guard';
import { PedidoController } from '../pedido/pedido.controller';
import { PedidoService } from '../pedido/pedido.service';
import { PedidoHistoricoController } from '../pedido/pedido-historico.controller';
import { PedidoHistoricoService } from '../pedido/pedido-historico.service';
import { ErpOutboxWorker } from './outbox/erp-outbox.worker';
import { ErpWriteGuard } from './erp-write.guard';
import {
  exigirComprasHabilitadas,
  exigirEscrituraErp,
} from './erp-write-policy';
import { ErpResolver } from './erp-resolver.service';

describe('Release NG con los seis flags false (HTTP real, servicios aislados)', () => {
  const originalEnv = { ...process.env };
  const flags = [
    'WG_API_ACTIVA',
    'WG_DESPACHO_ACTIVO',
    'WG_PAUSA',
    'WG_LECTURAS_ACTIVAS',
    'TIENDA_MANTENIMIENTO',
    'ERP_SOLO_LECTURA',
  ];
  const local = {
    external_id: 'test-release',
    erp_camino: 'NG',
    estado: 'APROBADO',
  };
  const repo = {
    findOneBy: jest.fn().mockResolvedValue(local),
    save: jest.fn(),
  };
  const wg = {
    consultarPedido: jest
      .fn()
      .mockResolvedValue({ caminoViejo: true, estado: 'facturado' }),
  };
  const pedidos = {
    encontrarPropio: jest.fn().mockResolvedValue(local),
  };
  const config = new ConfigService({
    APP_ENV: 'test', TIENDA_CONTEXTO_SECRET: 'synthetic-context-secret-only-for-tests', READ_API_TOKEN: 'test-read',
    API_TOKEN: 'test-default',
    WRITE_API_TOKEN: 'test-write',
    DASHBOARD_API_TOKEN: 'test-dashboard',
  });
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }])],
      controllers: [PedidoController, PedidoHistoricoController, TiendaController],
      providers: [TiendaContextService,
        { provide: ConfigService, useValue: config },
        { provide: PedidoService, useValue: pedidos },
        {
          provide: PedidoHistoricoService,
          useValue: new PedidoHistoricoService(repo as any, wg as any),
        },
        { provide: APP_GUARD, useClass: ErpWriteGuard },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalGuards(new ApiTokenGuard(app.get(Reflector), config));
    await app.init();
  });
  beforeEach(() => {
    for (const flag of flags) process.env[flag] = 'false';
    jest.clearAllMocks();
  });
  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  it('NG permanece disponible y no cambia su resolución', () => {
    expect(() => exigirComprasHabilitadas()).not.toThrow();
    expect(() => exigirEscrituraErp()).not.toThrow();
    const ng = {} as any;
    const resolver = new ErpResolver(ng);
    expect(resolver.caminoPedidoNuevo()).toBe('NG');
    expect(resolver.resolver('NG')).toBe(ng);
    expect(() => resolver.resolver('WG')).toThrow();
  });

  it('consultar el pedido habitual no invoca el endpoint histórico ni WG', async () => {
    const ctx = await request(app.getHttpServer()).post('/tienda/contexto').set('Origin', 'http://localhost:5173').send({}).expect(201);
    await request(app.getHttpServer())
      .get('/pedido/test-release')
      .set('Cookie', ctx.headers['set-cookie'][0].split(';')[0])
      .expect(200);
    expect(pedidos.encontrarPropio).toHaveBeenCalledTimes(1);
    expect(repo.findOneBy).not.toHaveBeenCalled();
    expect(wg.consultarPedido).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    'test-default',
    'test-write',
    'test-dashboard',
    'test-invalid',
  ])(
    'el histórico rechaza credencial %s antes de acceder a back/WG',
    async (token) => {
      const req = request(app.getHttpServer()).get(
        '/pedido/test-release/erp-historico',
      );
      if (token) req.set('Authorization', 'Bearer ' + token);
      await req.expect(token === 'test-dashboard' ? 403 : 401);
      expect(repo.findOneBy).not.toHaveBeenCalled();
      expect(wg.consultarPedido).not.toHaveBeenCalled();
    },
  );

  it('READ no puede consultar el historico aunque los seis flags esten apagados', async () => {
    await request(app.getHttpServer())
      .get('/pedido/test-release/erp-historico')
      .set('Authorization', 'Bearer test-read')
      .expect(401);
    expect(repo.findOneBy).not.toHaveBeenCalled();
    expect(wg.consultarPedido).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('el worker deshabilitado no reclama, renueva ni finaliza y no llama WG', async () => {
    const outbox = {
      reclamar: jest.fn(),
      renovar: jest.fn(),
      finalizar: jest.fn(),
    };
    const api = {
      consultarPedido: jest.fn(),
      enviarAlta: jest.fn(),
      registrarCobro: jest.fn(),
    };
    const worker = new ErpOutboxWorker(
      outbox as any,
      api as any,
      new ConfigService(Object.fromEntries(flags.map((f) => [f, 'false']))),
    );
    await worker.ejecutar();
    for (const fn of [...Object.values(outbox), ...Object.values(api)])
      expect(fn).not.toHaveBeenCalled();
  });
});
