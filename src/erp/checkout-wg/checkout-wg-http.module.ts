import {
  DynamicModule,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CheckoutWgV3Module } from '../checkout-wg-v3/checkout-wg-v3.module';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgReservaService } from './checkout-wg-reserva.service';
import { ReservaWgPort, ReservaWgDeshabilitada } from './reserva-wg.port';
import { CheckoutWgHttpController } from './checkout-wg-http.controller';
import { CheckoutWgHttpService } from './checkout-wg-http.service';
import { TiendaModule } from '../../tienda/tienda.module';
import { WgApiClient } from '../wg/wg-api.client';
import { ReservaWgHttp } from './reserva-wg-http.adapter';
import { CheckoutWgPagoService } from './checkout-wg-pago.service';
import { CheckoutWgPagoHttpController } from './checkout-wg-pago-http.controller';
import { CheckoutWgPagoHttpService } from './checkout-wg-pago-http.service';
import { PagoWgDeshabilitado, PagoWgPort } from './pago-wg.port';
import {
  PagoNaveSandboxV401,
  TransportePreparacionNaveFetch,
} from './nave-preparacion-cliente';

/** Doble cierre: publicar rutas de ensayo no autoriza por si solo un ALTA. */
export function crearPuertoReservaHttp(
  config: ConfigService,
  client: WgApiClient,
): ReservaWgPort {
  if (config.get('CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS', 'false') !== 'true')
    return new ReservaWgDeshabilitada();
  if (
    config.get('APP_ENV') !== 'test' ||
    config.get('CHECKOUT_WG_HTTP_ACTIVO', 'false') !== 'true' ||
    String(config.get('ERP_SOLO_LECTURA', 'false')) !== 'true'
  )
    throw new ServiceUnavailableException(
      'Reservas HTTP WG fuera del entorno de ensayo',
    );
  return new ReservaWgHttp(client, true);
}

/** El manual 2024 se acepta solo con doble flag de homologacion. */
export function crearPuertoPagoNaveSandbox(config: ConfigService): PagoWgPort {
  if (config.get('CHECKOUT_WG_NAVE_SANDBOX_ACTIVO', 'false') !== 'true')
    return new PagoWgDeshabilitado();
  if (
    config.get('APP_ENV') !== 'test' ||
    config.get('CHECKOUT_WG_HTTP_ACTIVO', 'false') !== 'true' ||
    config.get('NAVE_SANDBOX_CONTRATO_V401_CONFIRMADO', 'false') !== 'true' ||
    String(config.get('ERP_SOLO_LECTURA', 'false')) !== 'true' ||
    String(config.get('WG_API_ACTIVA', 'false')) !== 'false' ||
    String(config.get('WG_DESPACHO_ACTIVO', 'false')) !== 'false'
  )
    throw new ServiceUnavailableException(
      'Nave sandbox fuera del entorno de homologacion',
    );
  const value = (key: string) => config.get<string>(key, '');
  return new PagoNaveSandboxV401(
    {
      contratoDocumentalAceptado: true,
      authUrl: value('NAVE_SANDBOX_AUTH_URL'),
      authOriginAutorizado: value('NAVE_SANDBOX_AUTH_ORIGIN'),
      intencionUrl: value('NAVE_SANDBOX_PAYMENT_URL'),
      intencionOriginAutorizado: value('NAVE_SANDBOX_PAYMENT_ORIGIN'),
      checkoutOriginAutorizado: value('NAVE_SANDBOX_CHECKOUT_ORIGIN'),
      callbackUrl: value('NAVE_SANDBOX_CALLBACK_URL'),
      callbackOriginAutorizado: value('NAVE_SANDBOX_CALLBACK_ORIGIN'),
      clientId: value('NAVE_SANDBOX_CLIENT_ID'),
      clientSecret: value('NAVE_SANDBOX_CLIENT_SECRET'),
      audience: value('NAVE_SANDBOX_AUDIENCE'),
      platform: value('NAVE_SANDBOX_PLATFORM'),
      storeId: value('NAVE_SANDBOX_STORE_ID'),
    },
    new TransportePreparacionNaveFetch(),
  );
}

/** No registra entidades ni rutas en la instancia NG por defecto. */
@Module({})
export class CheckoutWgHttpModule {
  static register(): DynamicModule {
    if (process.env.CHECKOUT_WG_HTTP_ACTIVO !== 'true')
      return { module: CheckoutWgHttpModule };
    // ConfigService se evalua despues de cargar/validar .env. La seleccion del
    // modulo exige variable explicita del proceso, no carga tablas por accidente.
    return {
      module: CheckoutWgHttpModule,
      imports: [
        ConfigModule,
        TypeOrmModule.forFeature([CheckoutWgIntento], 'back'),
        CheckoutWgV3Module,
        TiendaModule,
      ],
      controllers: [CheckoutWgHttpController, CheckoutWgPagoHttpController],
      providers: [
        CheckoutWgHttpService,
        CheckoutWgPagoHttpService,
        CheckoutWgIntentoService,
        CheckoutWgReservaService,
        CheckoutWgPagoService,
        WgApiClient,
        {
          provide: ReservaWgPort,
          inject: [ConfigService, WgApiClient],
          useFactory: crearPuertoReservaHttp,
        },
        {
          provide: PagoWgPort,
          inject: [ConfigService],
          useFactory: crearPuertoPagoNaveSandbox,
        },
      ],
    };
  }
}
