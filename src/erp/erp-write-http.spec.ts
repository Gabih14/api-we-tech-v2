import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { StkExistenciaController } from '../stk-existencia/stk-existencia.controller';
import { StkExistenciaService } from '../stk-existencia/stk-existencia.service';
import { VtaClienteController } from '../vta_cliente/vta_cliente.controller';
import { VtaClienteService } from '../vta_cliente/vta_cliente.service';
import { ApiTokenGuard } from '../common/guards/api-token.guard';
import { NgErpOperations } from './ng-erp-operations';
import { ErpWriteGuard } from './erp-write.guard';

describe('D1 HTTP con controladores reales y persistencia simulada', () => {
  let app: INestApplication;
  const before = { ...process.env };
  const create = jest.fn().mockResolvedValue({ ok: true });
  const saveDireccionLink = jest.fn().mockResolvedValue({ ok: true });
  const reconciliarReservasHuerfanas = jest.fn();
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [StkExistenciaController, VtaClienteController],
      providers: [
        { provide: StkExistenciaService, useValue: { create } },
        { provide: VtaClienteService, useValue: { saveDireccionLink } },
        {
          provide: NgErpOperations,
          useValue: { reconciliarReservasHuerfanas },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalGuards(
      new ErpWriteGuard(),
      new ApiTokenGuard(
        new Reflector(),
        new ConfigService({ API_TOKEN: 'exposed-public', DASHBOARD_API_TOKEN: 'local', WRITE_API_TOKEN: 'local' }),
      ),
    );
    await app.init();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ERP_SOLO_LECTURA = 'true';
  });
  afterAll(async () => {
    process.env = before;
    await app.close();
  });

  it('rechaza administración ERP antes de ejecutar los servicios', async () => {
    await request(app.getHttpServer())
      .post('/stk-existencia')
      .set('Authorization', 'Bearer local')
      .send({})
      .expect(503);
    await request(app.getHttpServer())
      .post('/stk-existencia/reservas/reconciliar')
      .set('Authorization', 'Bearer local')
      .send({})
      .expect(503);
    expect(create).not.toHaveBeenCalled();
    expect(reconciliarReservasHuerfanas).not.toHaveBeenCalled();
  });
  it('permite la operación de dirección en back sin relajar autenticación', async () => {
    await request(app.getHttpServer())
      .put('/vta-cliente/test/direccion-link')
      .send({ link: 'https://maps.example.invalid/test' })
      .expect(401);
    await request(app.getHttpServer())
      .put('/vta-cliente/test/direccion-link')
      .set('Authorization', 'Bearer local')
      .send({ link: 'https://maps.example.invalid/test' })
      .expect(200);
    expect(saveDireccionLink).toHaveBeenCalledTimes(1);
  });
  it('con controles desactivados delega al servicio NG original', async () => {
    process.env.ERP_SOLO_LECTURA = 'false';
    process.env.TIENDA_MANTENIMIENTO = 'false';
    process.env.WG_API_ACTIVA = 'false';
    await request(app.getHttpServer())
      .post('/stk-existencia')
      .set('Authorization', 'Bearer local')
      .send({})
      .expect(201);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
