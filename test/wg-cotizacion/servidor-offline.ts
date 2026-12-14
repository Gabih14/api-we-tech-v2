/**
 * Nest real (catalogo WG, contexto de tienda y cotizacion V3) sobre una captura.
 * No lee .env, no abre MySQL y no llama a WG, NG, Google ni pagos. Solo escucha
 * en 127.0.0.1 y no registra ninguna ruta de pedidos ni cobros.
 *
 *   npx ts-node -T test/wg-cotizacion/servidor-offline.ts [CAPTURA]
 *
 * Sin CAPTURA usa datos sinteticos. DOL, ruta, tarifa, cupon y atributos son
 * siempre ficticios: los importes no sirven como evidencia comercial.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Body, Controller, Get, NotFoundException, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ClerkService } from '../../src/auth/clerk.service';
import { BasMonedaService } from '../../src/bas-moneda/bas-moneda.service';
import { CuponService } from '../../src/cupon/cupon.service';
import { DeliveryConfigService } from '../../src/delivery-config/delivery-config.service';
import { EcommerceUsuariosService } from '../../src/ecommerce-usuarios/ecommerce-usuarios.service';
import { CheckoutWgV3Controller } from '../../src/erp/checkout-wg-v3/checkout-wg-v3.controller';
import { CheckoutWgV3Service } from '../../src/erp/checkout-wg-v3/checkout-wg-v3.service';
import { NgErpOperations } from '../../src/erp/ng-erp-operations';
import { WgApiClient } from '../../src/erp/wg/wg-api.client';
import { WgAtributosService } from '../../src/erp/wg/wg-atributos.service';
import { WgCatalogoService } from '../../src/erp/wg/wg-catalogo.service';
import { MapsService } from '../../src/maps/maps.service';
import { StkItemController } from '../../src/stk-item/stk-item.controller';
import { TiendaContextService } from '../../src/tienda/tienda-context.service';
import { TiendaController } from '../../src/tienda/tienda.controller';
import { TiendaGuard } from '../../src/tienda/tienda.guard';
import { atributosSinteticos, capturaSintetica } from './captura-sintetica';

const PUERTO = Number(process.env.PUERTO ?? 3399);
const prueba = { tarifaEnvio: '4500.00', rutas: [] as string[] };
const prohibido = (nombre: string) =>
  new Proxy(
    {},
    {
      get: (_, propiedad) =>
        // Nest inspecciona estas propiedades al armar el modulo.
        typeof propiedad === 'symbol' ||
        ['then', 'constructor'].includes(propiedad) ||
        /^(on|before)[A-Z]/.test(propiedad)
          ? undefined
          : () => {
              throw new Error(`${nombre} prohibido en la prueba offline`);
            },
    },
  );

@Controller('__prueba')
class PruebaController {
  @Get()
  estado() {
    return prueba;
  }
  @Post('tarifa')
  tarifa(@Body() body: { tarifaEnvio: string }) {
    prueba.tarifaEnvio = body.tarifaEnvio;
    return prueba;
  }
}

async function iniciar() {
  const ruta = process.argv[2];
  const { items } = (
    ruta ? JSON.parse(readFileSync(ruta, 'utf8')) : capturaSintetica
  ) as { items: unknown[] };
  const config = new ConfigService({
    APP_ENV: 'test',
    WG_LECTURAS_ACTIVAS: 'true',
    WG_API_ACTIVA: 'false',
    WG_DESPACHO_ACTIVO: 'false',
    WG_CATALOGO_MAYORISTA_AUTORIZADO: 'false',
    ERP_SOLO_LECTURA: 'true',
    TIENDA_MANTENIMIENTO: 'true',
    WG_CATALOGO_MONEDA: 'PES',
    TIENDA_CONTEXTO_SECRET: randomBytes(32).toString('hex'),
  });
  const modulo = await Test.createTestingModule({
    controllers: [
      StkItemController,
      TiendaController,
      CheckoutWgV3Controller,
      PruebaController,
    ],
    providers: [
      CheckoutWgV3Service,
      WgCatalogoService,
      TiendaContextService,
      TiendaGuard,
      { provide: ConfigService, useValue: config },
      { provide: NgErpOperations, useValue: prohibido('NG') },
      {
        provide: WgApiClient,
        useValue: {
          leerItems: (pagina: number, porPagina: number, lista: string) => {
            if (lista !== 'MINORISTA') throw new Error('Lista no habilitada');
            const inicio = (pagina - 1) * porPagina;
            return Promise.resolve({
              total: items.length,
              pagina,
              porPagina,
              items: items.slice(inicio, inicio + porPagina),
            });
          },
        },
      },
      {
        provide: WgAtributosService,
        useValue: {
          leerIdentidades: (pedidos: { id: string }[]) =>
            Promise.resolve(
              new Map(
                pedidos.map(({ id }) => [
                  id,
                  atributosSinteticos[id] ?? { marca: null, material: null },
                ]),
              ),
            ),
        },
      },
      {
        provide: BasMonedaService,
        useValue: {
          findOne: () =>
            Promise.resolve({ id: 'DOL', cotizacion: '1450.5000' }),
        },
      },
      {
        provide: MapsService,
        useValue: {
          getVerifiedDistanceToDestination: (calle: string, ciudad: string) =>
            Promise.resolve({
              destinationResolved: `${calle}, ${ciudad} (ruta ficticia)`,
              raw: { distance: { value: 10_500 } },
            }),
        },
      },
      {
        provide: DeliveryConfigService,
        useValue: {
          cotizarEnvio: () =>
            Promise.resolve({
              moneda: 'PES',
              costoTotalExacto: prueba.tarifaEnvio,
            }),
        },
      },
      {
        provide: CuponService,
        useValue: {
          validarUsoCupon: ({ cupon_id }: { cupon_id: string }) => {
            if (cupon_id !== 'PRUEBA30')
              throw new NotFoundException('Cupon de prueba inexistente');
          },
          resolverPorcentajePorModalidad: () =>
            Promise.resolve({
              porcentajeAplicado: 30,
              categoriaAplicable: null,
            }),
        },
      },
      { provide: ClerkService, useValue: prohibido('Clerk') },
      { provide: EcommerceUsuariosService, useValue: prohibido('Usuarios') },
    ],
  }).compile();
  const app = modulo.createNestApplication();
  app.enableCors({ origin: 'http://localhost:5173', credentials: true });
  app.use(
    (req: { method: string; url: string }, _res: unknown, next: () => void) => {
      prueba.rutas.push(`${req.method} ${req.url}`);
      next();
    },
  );
  await app.listen(PUERTO, '127.0.0.1');
  console.log(
    JSON.stringify({
      listo: true,
      url: `http://127.0.0.1:${PUERTO}`,
      items: items.length,
      captura: ruta ? 'ARCHIVO' : 'SINTETICA',
    }),
  );
}

iniciar().catch((error) => {
  console.error(error);
  process.exit(1);
});
