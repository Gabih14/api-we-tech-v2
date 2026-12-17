import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';
import { ApiTokenGuard } from '../common/guards/api-token.guard';
import { ClienteDireccionLink } from './entities/cliente-direccion-link.entity';
import { VtaCliente } from './entities/vta_cliente.entity';
import { VtaClienteController } from './vta_cliente.controller';
import { VtaClienteService } from './vta_cliente.service';

describe('POST /vta-cliente/consulta', () => {
  const findOne = jest.fn();
  const findDireccionLink = jest.fn();
  const saveDireccionLink = jest.fn();
  const cliente = {
    id: '20-43280228-1',
    razonSocial: 'Comercio Ejemplo',
    email: 'maria@gmail.com',
    telefono: '+54 9 261 555 1234',
    direccion: 'Av. Independencia 123',
    localidad: 'Buenos Aires',
    cpa: 'C1099ABC',
    observaciones: 'Entregar por la entrada lateral.',
  };
  let app: INestApplication;

  beforeEach(async () => {
    findOne.mockReset().mockImplementation(async ({ where }) =>
      where.id === cliente.id ? cliente : null,
    );
    findDireccionLink.mockReset().mockResolvedValue(null);
    saveDireccionLink.mockReset().mockImplementation(async (entidad) => entidad);
    const config = new ConfigService({ API_TOKEN: 'exposed-test', DASHBOARD_API_TOKEN: 'token-de-prueba' });
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ limit: 300, ttl: 60_000 }])],
      controllers: [VtaClienteController],
      providers: [
        VtaClienteService,
        { provide: ConfigService, useValue: config },
        { provide: getRepositoryToken(VtaCliente), useValue: { findOne } },
        {
          provide: getRepositoryToken(ClienteDireccionLink, 'back'),
          useValue: {
            findOne: findDireccionLink,
            create: (entidad: Partial<ClienteDireccionLink>) => entidad,
            save: saveDireccionLink,
          },
        },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
    app.useGlobalGuards(new ApiTokenGuard(app.get(Reflector), config));
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  function consultar(cuit: string, ip = '192.0.2.1') {
    return request(app.getHttpServer())
      .post('/vta-cliente/consulta')
      .set('X-Forwarded-For', ip)
      .send({ cuit });
  }

  it('devuelve el resumen del checkout con contactos tapados y sin requerir un secreto', async () => {
    const link = 'https://maps.google.com/?q=Av+Independencia+123';
    findDireccionLink.mockImplementation(async ({ where }) =>
      where.clienteId === '20432802281'
        ? { clienteId: where.clienteId, link, direccionTexto: cliente.direccion }
        : null,
    );
    const response = await consultar('20432802281')
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(response.body).toEqual({
      razonSocial: 'Comercio Ejemplo',
      emailHint: 'm***@g***.***',
      telefonoHint: '****1234',
      observaciones: cliente.observaciones,
      direccionSeparada: {
        calle: 'Av. Independencia', numero: '123', ciudad: 'Buenos Aires', codigoPostal: '1099',
      },
      direccionLink: { link },
    });
    expect(findDireccionLink).toHaveBeenCalledWith({ where: { clienteId: '20432802281' } });
    await consultar('20-43280228-1').expect(200, response.body);
    expect(findOne).toHaveBeenCalledWith({
      where: { id: cliente.id },
      select: {
        id: true,
        razonSocial: true,
        email: true,
        telefono: true,
        direccion: true,
        localidad: true,
        cpa: true,
        observaciones: true,
      },
    });
  });

  it('encuentra el link guardado con un CUIT con guiones', async () => {
    const link = 'https://maps.google.com/?q=Av+Independencia+123';
    const pin = { latitud: -32.99, longitud: -68.79 };
    findDireccionLink.mockImplementation(async ({ where }) =>
      where.clienteId === cliente.id ? { link, ...pin } : null,
    );

    const response = await consultar('20432802281').expect(200);

    expect(response.body.direccionLink).toEqual({ link, pin });
    expect(findDireccionLink).toHaveBeenCalledWith({ where: { clienteId: cliente.id } });
  });

  it('devuelve una dirección vacía y link nulo cuando no hay domicilio guardado', async () => {
    findOne.mockResolvedValueOnce({ ...cliente, direccion: null, localidad: null, cpa: null });

    const response = await consultar('20432802281').expect(200);

    expect(response.body.observaciones).toBe(cliente.observaciones);
    expect(response.body.direccionSeparada).toEqual({ calle: '', numero: '', ciudad: '', codigoPostal: '' });
    expect(response.body.direccionLink).toBeNull();
  });

  it('devuelve observaciones nulas cuando el cliente no tiene notas', async () => {
    findOne.mockResolvedValueOnce({ ...cliente, observaciones: null });

    const response = await consultar('20432802281').expect(200);

    expect(response.body.observaciones).toBeNull();
  });

  it('omite el pin si las coordenadas guardadas están incompletas', async () => {
    const link = 'https://maps.app.goo.gl/test';
    findDireccionLink.mockResolvedValue({ link, latitud: -32.99, longitud: null });

    const response = await consultar('20432802281').expect(200);

    expect(response.body.direccionLink).toEqual({ link });
  });

  it('permite guardar un pin completo por CUIT y rechaza coordenadas fuera de rango', async () => {
    const link = 'https://maps.app.goo.gl/test';
    const guardar = (pin: object) => request(app.getHttpServer())
      .put('/vta-cliente/20432802281/direccion-link')
      .set('Authorization', 'Bearer token-de-prueba')
      .send({ link, pin });

    await guardar({ latitud: -32.99 }).expect(400);
    await guardar({ latitud: -32.99, longitud: -181 }).expect(400);
    expect(saveDireccionLink).not.toHaveBeenCalled();

    await guardar({ latitud: -32.99, longitud: -68.79 }).expect(200);
    expect(saveDireccionLink).toHaveBeenCalledWith(expect.objectContaining({
      clienteId: '20432802281', link, latitud: -32.99, longitud: -68.79,
    }));
  });

  it('valida el CUIT y mantiene protegida la consulta completa', async () => {
    await request(app.getHttpServer()).get('/vta-cliente/20432802281').expect(401);
    await consultar('123').expect(400);
    expect(findOne).not.toHaveBeenCalled();
    await consultar('20999999999').expect(404);
    expect(findDireccionLink).not.toHaveBeenCalled();
  });

  it('frena la consulta número 11 por IP y permite consultar desde otra IP', async () => {
    for (let i = 0; i < 10; i++) {
      await consultar('20432802281').expect(200);
    }
    await consultar('20999999999').expect(429);
    await consultar('20432802281', '192.0.2.2').expect(200);
  });
});
