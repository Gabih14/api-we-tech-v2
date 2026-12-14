import { TiendaController } from '../tienda/tienda.controller';
import { TiendaContextService } from '../tienda/tienda-context.service';
jest.mock('uuid', () => ({ v4: () => 'test-wg-catalogo' }));
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { StkItemController } from './stk-item.controller';
import { WgCatalogoService } from '../erp/wg/wg-catalogo.service';
import { NgErpOperations } from '../erp/ng-erp-operations';
import { WgApiClient } from '../erp/wg/wg-api.client';
import { ClerkService } from '../auth/clerk.service';
import { EcommerceUsuariosService } from '../ecommerce-usuarios/ecommerce-usuarios.service';
import { EstadoMayorista } from '../ecommerce-usuarios/entities/ecommerce-usuario.entity';
import { PedidoController } from '../pedido/pedido.controller';
import { PedidoService } from '../pedido/pedido.service';

describe('Catalogo WG en endpoints existentes (HTTP local, sin bases/WG)', () => {
  let app: INestApplication;
  const entorno = { ...process.env };
  const config = new ConfigService({
    APP_ENV: 'test', TIENDA_CONTEXTO_SECRET: 'synthetic-context-secret-only-for-tests',
    WG_LECTURAS_ACTIVAS: 'true',
    WG_CATALOGO_MAYORISTA_AUTORIZADO: 'true',
    WG_API_ACTIVA: 'false',
    WG_DESPACHO_ACTIVO: 'false',
    ERP_SOLO_LECTURA: 'true',
    WG_CATALOGO_MONEDA: 'PES',
    WHOLESALE_MIN_PURCHASE_KG: '5',
    API_TOKEN: 'test-api',
  });
  const ng = { leerCatalogo: jest.fn().mockResolvedValue([]) };
  const wg = {
    leerItems: jest
      .fn()
      .mockResolvedValue({ total: 0, pagina: 1, porPagina: 200, items: [] }),
  };
  // Ejecuta la precondicion real, sin repositorios: debe detenerse antes de usarlos.
  const pedido = Object.create(PedidoService.prototype) as PedidoService;
  const crear = jest.fn((dto) => pedido.crear(dto));

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [StkItemController, PedidoController, TiendaController],
      providers: [TiendaContextService,
        WgCatalogoService,
        { provide: ConfigService, useValue: config },
        { provide: NgErpOperations, useValue: ng },
        { provide: WgApiClient, useValue: wg },
        { provide: PedidoService, useValue: { crear } },
        {
          provide: ClerkService,
          useValue: {
            authorizedParties: [],
            publishableKey: 'test',
            client: {
              authenticateRequest: jest.fn(async (req: Request) => {
                const token = req.headers.get('authorization');
                return {
                  isAuthenticated:
                    token === 'Bearer test-approved' ||
                    token === 'Bearer test-regular',
                  toAuth: () => ({
                    userId:
                      token === 'Bearer test-approved'
                        ? 'test-approved'
                        : 'test-regular',
                    sessionId: 'test-session',
                  }),
                };
              }),
            },
          },
        },
        {
          provide: EcommerceUsuariosService,
          useValue: {
            findByClerkUserId: jest.fn(async (id: string) => ({
              estadoMayorista:
                id === 'test-approved'
                  ? EstadoMayorista.APROBADO
                  : EstadoMayorista.PENDIENTE,
            })),
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    config.set('WG_LECTURAS_ACTIVAS', 'true');
  });
  afterEach(() => {
    process.env = { ...entorno };
  });
  afterAll(async () => app.close());

  it('mantiene GET catalogo como arreglo compatible con React', async () => {
    await request(app.getHttpServer())
      .get('/stk-item/catalogo?material=PLA')
      .expect(200, { fuente: 'WG', productos: [], compraHabilitada: false });
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
  });
  it('mantiene la autenticacion mayorista: anonimo 401 y cliente no aprobado 403', async () => {
    await request(app.getHttpServer())
      .get('/stk-item/catalogo/mayorista')
      .expect(401);
    await request(app.getHttpServer())
      .get('/stk-item/catalogo/mayorista')
      .set('Authorization', 'Bearer test-regular')
      .expect(403);
    expect(wg.leerItems).not.toHaveBeenCalled();
  });
  it('mayorista aprobado conserva el envoltorio y puede pedir MAYORISTA', async () => {
    await request(app.getHttpServer())
      .get('/stk-item/catalogo/mayorista')
      .set('Authorization', 'Bearer test-approved')
      .expect(200, { fuente: 'WG', compraHabilitada: false, minimumPurchaseKg: 5, products: [] });
    expect(wg.leerItems).toHaveBeenCalledWith(1, 200, 'MAYORISTA');
  });
  it('con lecturas apagadas devuelve NG sin llamar WG', async () => {
    config.set('WG_LECTURAS_ACTIVAS', 'false');
    await request(app.getHttpServer())
      .get('/stk-item/catalogo')
      .expect(200, []);
    expect(wg.leerItems).not.toHaveBeenCalled();
  });
  it('POST pedido no alcanza stock, persistencia ni NAVE en modo catalogo WG', async () => {
    process.env.WG_LECTURAS_ACTIVAS = 'true';
    const ctx = await request(app.getHttpServer()).post('/tienda/contexto').set('Origin', 'http://localhost:5173').send({}).expect(201);
    const response = await request(app.getHttpServer())
      .post('/pedido')
      .set('Origin', 'http://localhost:5173').set('X-Tienda-CSRF', ctx.body.csrfToken)
      .set('Cookie', ctx.headers['set-cookie'][0].split(';')[0])
      .set('Authorization', 'Bearer test-api')
      .send({})
      .expect(503);
    expect(response.body.code).toBe('ERR_CATALOGO_WG_SOLO_LECTURA');
    expect(crear).toHaveBeenCalledTimes(1);
    expect(wg.leerItems).not.toHaveBeenCalled();
  });
});
