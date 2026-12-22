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
import {
  leerLimiteReservaLab,
  LIMITE_RESERVA_LAB,
  VARIABLE_LIMITE_RESERVA_LAB,
} from './reserva-lab.limite';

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
  // Laboratorio: sin limite de reserva unica no hay ALTA real por HTTP.
  if (!leerLimiteReservaLab(config.get(VARIABLE_LIMITE_RESERVA_LAB)))
    throw new ServiceUnavailableException(
      'Reservas HTTP WG exigen el limite de reserva unica de laboratorio',
    );
  return new ReservaWgHttp(client, true);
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
      controllers: [CheckoutWgHttpController],
      providers: [
        CheckoutWgHttpService,
        CheckoutWgIntentoService,
        CheckoutWgReservaService,
        WgApiClient,
        {
          provide: LIMITE_RESERVA_LAB,
          inject: [ConfigService],
          useFactory: (config: ConfigService) =>
            leerLimiteReservaLab(config.get(VARIABLE_LIMITE_RESERVA_LAB)),
        },
        {
          provide: ReservaWgPort,
          inject: [ConfigService, WgApiClient],
          useFactory: crearPuertoReservaHttp,
        },
      ],
    };
  }
}
