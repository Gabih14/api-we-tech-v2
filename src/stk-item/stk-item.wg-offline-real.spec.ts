import * as fs from 'node:fs';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { StkItemController } from './stk-item.controller';
import { ColorsController } from '../colors/colors.controller';
import { ColorsService } from '../colors/colors.service';
import { WgCatalogoService } from '../erp/wg/wg-catalogo.service';
import { NgErpOperations } from '../erp/ng-erp-operations';
import { WgApiClient } from '../erp/wg/wg-api.client';
import { ClerkService } from '../auth/clerk.service';
import { EcommerceUsuariosService } from '../ecommerce-usuarios/ecommerce-usuarios.service';

const captureFile = process.env.WG_V2_CAPTURE_FILE;
const describeOffline = captureFile ? describe : describe.skip;

describeOffline('V2 real offline: Nest HTTP sobre captura privada', () => {
  let app: INestApplication;
  let items: Record<string, unknown>[];
  let outputFile: string | undefined;
  const ng = {
    leerCatalogo: jest.fn(() => {
      throw new Error('NG prohibido en replay WG');
    }),
  };
  const wg = { leerItems: jest.fn() };
  const config = new ConfigService({
    APP_ENV: 'test',
    WG_LECTURAS_ACTIVAS: 'true',
    WG_CATALOGO_MAYORISTA_AUTORIZADO: 'false',
    WG_API_ACTIVA: 'false',
    WG_DESPACHO_ACTIVO: 'false',
    ERP_SOLO_LECTURA: 'true',
    TIENDA_MANTENIMIENTO: 'true',
    WG_CATALOGO_MONEDA: 'PES',
    WHOLESALE_MIN_PURCHASE_KG: '5',
  });

  beforeAll(async () => {
    if (!captureFile) throw new Error('Falta WG_V2_CAPTURE_FILE');
    const capture = JSON.parse(fs.readFileSync(captureFile, 'utf8'));
    if (!Array.isArray(capture?.items) || capture.items.length !== 1447)
      throw new Error('Captura V2 privada no conforme');
    items = capture.items;
    outputFile = process.env.WG_V2_BACKEND_DTO_FILE;
    wg.leerItems.mockImplementation(
      async (pagina: number, porPagina: number, lista: string) => {
        if (lista !== 'MINORISTA' || porPagina !== 200)
          throw new Error('Replay fuera de alcance');
        const inicio = (pagina - 1) * porPagina;
        return {
          total: items.length,
          pagina,
          porPagina,
          items: items.slice(inicio, inicio + porPagina),
        };
      },
    );
    const module = await Test.createTestingModule({
      controllers: [StkItemController, ColorsController],
      providers: [
        WgCatalogoService,
        { provide: ConfigService, useValue: config },
        { provide: NgErpOperations, useValue: ng },
        { provide: WgApiClient, useValue: wg },
        { provide: ColorsService, useValue: { findAll: jest.fn() } },
        {
          provide: ClerkService,
          useValue: {
            authorizedParties: [],
            publishableKey: 'offline-replay',
            client: {
              authenticateRequest: jest.fn(async () => ({
                isAuthenticated: false,
                toAuth: () => ({}),
              })),
            },
          },
        },
        {
          provide: EcommerceUsuariosService,
          useValue: { findByClerkUserId: jest.fn() },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => app?.close());

  it('sirve la captura completa, comparte cache y mantiene compra bloqueada', async () => {
    const [first, concurrent] = await Promise.all([
      request(app.getHttpServer()).get('/stk-item/catalogo').expect(200),
      request(app.getHttpServer()).get('/stk-item/catalogo').expect(200),
    ]);
    expect(first.body).toEqual(concurrent.body);
    expect(first.body).toMatchObject({ fuente: 'WG', compraHabilitada: false });
    expect(first.body.productos).toHaveLength(440);
    const variants = first.body.productos.flatMap(
      (product: { variantes: unknown[] }) => product.variantes,
    );
    expect(variants).toHaveLength(1022);
    expect(
      first.body.productos.every(
        (product: { lecturaWg: { compraHabilitada: boolean } }) =>
          product.lecturaWg.compraHabilitada === false,
      ),
    ).toBe(true);
    expect(wg.leerItems).toHaveBeenCalledTimes(8);
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
    if (outputFile) fs.writeFileSync(outputFile, JSON.stringify(first.body), { mode: 0o600 });
  });

  it('deriva facetas y colores desde el mismo snapshot sin NG', async () => {
    const facets = await request(app.getHttpServer())
      .get('/stk-item/atributos/facetas')
      .expect(200);
    expect(Array.isArray(facets.body)).toBe(true);
    await request(app.getHttpServer()).get('/colors').expect(200, []);
    expect(wg.leerItems).toHaveBeenCalledTimes(8);
    expect(ng.leerCatalogo).not.toHaveBeenCalled();
  });
});
