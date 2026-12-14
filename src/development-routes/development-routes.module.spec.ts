import { INestApplication, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { ApiTokenGuard } from '../common/guards/api-token.guard';
import { PedidoModule } from '../pedido/pedido.module';
import { PedidoService } from '../pedido/pedido.service';
import { StkItemModule } from '../stk-item/stk-item.module';
import { StkItemService } from '../stk-item/stk-item.service';
import { DevelopmentRoutesModule } from './development-routes.module';

jest.mock('uuid', () => ({ v4: jest.fn() }));

@Module({
  providers: [
    {
      provide: PedidoService,
      useValue: { procesarNotificacionDeNave: () => ({ estado: 'APROBADO' }) },
    },
  ],
  exports: [PedidoService],
})
class FakePedidoModule {}

@Module({
  providers: [
    {
      provide: StkItemService,
      useValue: { create: jest.fn(), update: jest.fn(), remove: jest.fn() },
    },
  ],
  exports: [StkItemService],
})
class FakeStkItemModule {}

describe('DevelopmentRoutesModule', () => {
  const originalAppEnv = process.env.APP_ENV;
  let app: INestApplication;

  async function start(appEnv?: string) {
    if (appEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = appEnv;

    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }),
        DevelopmentRoutesModule.register(),
      ],
    })
      .overrideModule(PedidoModule)
      .useModule(FakePedidoModule)
      .overrideModule(StkItemModule)
      .useModule(FakeStkItemModule)
      .compile();

    app = module.createNestApplication();
    const config = new ConfigService({ API_TOKEN: 'exposed-general', DASHBOARD_API_TOKEN: 'test-api-token' });
    app.useGlobalGuards(new ApiTokenGuard(app.get(Reflector), config));
    await app.init();
    return request(app.getHttpServer());
  }

  afterEach(async () => {
    if (originalAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = originalAppEnv;
    await app?.close();
  });

  it.each(['production', undefined])(
    'does not register the routes for APP_ENV=%s',
    async (env) => {
      const api = await start(env);

      await api.post('/pedido/nave-webhook/test').expect(404);
      await api.post('/stk-item').expect(404);
      await api.patch('/stk-item/item-1').expect(404);
      await api.delete('/stk-item/item-1').expect(404);
    },
  );

  it.each(['development', 'staging'])(
    'preserves route access for APP_ENV=%s',
    async (env) => {
      const api = await start(env);
      const token = 'Bearer test-api-token';

      await api.post('/pedido/nave-webhook/test').send({}).expect(200);
      await api.post('/stk-item').expect(401);
      await api
        .post('/stk-item')
        .set('Authorization', token)
        .send({})
        .expect(201);
      await api
        .patch('/stk-item/item-1')
        .set('Authorization', token)
        .send({})
        .expect(200);
      await api
        .delete('/stk-item/item-1')
        .set('Authorization', token)
        .expect(200);
    },
  );
});
