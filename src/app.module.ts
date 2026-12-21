import { Module } from '@nestjs/common';
import { validateErpConfig } from './erp/erp.config';
import { CheckoutWgHttpModule } from './erp/checkout-wg/checkout-wg-http.module';
import { ErpDataSource } from './erp/erp-data-source';
import { ErpWriteGuard } from './erp/erp-write.guard';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { TiendaModule } from './tienda/tienda.module';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DiscountRuleModule } from './discount-rules/discount-rule.module';

import { StkItemModule } from './stk-item/stk-item.module';
import { StkExistenciaModule } from './stk-existencia/stk-existencia.module';
import { StkDepositoModule } from './stk-deposito/stk-deposito.module';
import { StkPrecioModule } from './stk-precio/stk-precio.module';
import { BasMonedaModule } from './bas-moneda/bas-moneda.module';
import { SysImageModule } from './sys_image/sys_image.module';
import { StkFamiliaModule } from './stk_familia/stk_familia.module';
import { PedidoModule } from './pedido/pedido.module';
import { VtaComprobanteModule } from './vta-comprobante/vta-comprobante.module';
import { VtaComprobanteItemModule } from './vta-comprobante-item/vta-comprobante-item.module';
import { MapsModule } from './maps/maps.module';
import { MailerModule } from './mailer/mailer.module';
import { VtaClienteModule } from './vta_cliente/vta_cliente.module';
import { CuponModule } from './cupon/cupon.module';
import { CuponUsoModule } from './cupon_uso/cupon_uso.module';
import { CntAsientoModule } from './cnt-asiento/cnt-asiento.module';
import { CntMovimientoModule } from './cnt-movimiento/cnt-movimiento.module';
import { VtaComprobanteAsientoModule } from './vta_comprobante_asiento/vta_comprobante_asiento.module';
import { VtaCobroModule } from './vta-cobro/vta-cobro.module';
import { VtaCobroFacturaModule } from './vta-cobro-factura/vta-cobro-factura.module';
import { VtaCobroMedioModule } from './vta-cobro-medio/vta-cobro-medio.module';
import { ColorsModule } from './colors/colors.module';
import { EsperaModule } from './espera/espera.module';
import { DeliveryConfigModule } from './delivery-config/delivery-config.module';
import { SeoModule } from './seo/seo.module';
import { AuthModule } from './auth/auth.module';
import { StkAtributoModule } from './stk-atributo/stk-atributo.module';
import { AdminTaxonomiaModule } from './admin-taxonomia/admin-taxonomia.module';
import { DevelopmentRoutesModule } from './development-routes/development-routes.module';
import { CheckoutWgV3Module } from './erp/checkout-wg-v3/checkout-wg-v3.module';
import {
  DEFAULT_RATE_LIMIT_GLOBAL,
  DEFAULT_RATE_LIMIT_TTL_MS,
  RATE_LIMIT_GLOBAL,
  RATE_LIMIT_TTL_MS,
} from './common/rate-limit/rate-limit.config';

function getConfiguredRateLimit(
  config: ConfigService,
  name: string,
  defaultValue: number,
): number {
  const value = Number(config.get<string>(name));

  if (!Number.isFinite(value) || value <= 0) {
    return defaultValue;
  }

  return value;
}

@Module({
  imports: [
    // Cargar variables de entorno de forma global
    ConfigModule.forRoot({ isGlobal: true, validate: validateErpConfig }),

    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => [
        {
          ttl: getConfiguredRateLimit(
            config,
            RATE_LIMIT_TTL_MS,
            DEFAULT_RATE_LIMIT_TTL_MS,
          ),
          limit: getConfiguredRateLimit(
            config,
            RATE_LIMIT_GLOBAL,
            DEFAULT_RATE_LIMIT_GLOBAL,
          ),
        },
      ],
      inject: [ConfigService],
    }),

    // 🟡 Conexión Nacional Software (wetechv2)
    TypeOrmModule.forRootAsync({
      dataSourceFactory: async (options) => new ErpDataSource(options!),
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'mysql',
        host: config.get<string>('DB_HOST'),
        port: +config.get<number>('DB_PORT', 3306),
        username: config.get<string>('DB_USERNAME'),
        password: config.get<string>('DB_PASSWORD'),
        database: config.get<string>('DB_NAME'),
        autoLoadEntities: true,
        synchronize: false,
      }),
      inject: [ConfigService],
    }),

    // 🔵 Conexión a BD propia (we_tech_back)
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      name: 'back',
      useFactory: (config: ConfigService) => ({
        name: 'back',
        type: 'mysql',
        host: config.get<string>('BACK_DB_HOST'),
        port: +config.get<number>('BACK_DB_PORT', 3306),
        username: config.get<string>('BACK_DB_USERNAME'),
        password: config.get<string>('BACK_DB_PASSWORD'),
        database: config.get<string>('BACK_DB_NAME'),
        autoLoadEntities: true,
        synchronize: false,
      }),
      inject: [ConfigService],
    }),

    // Otros módulos
    StkItemModule,
    StkExistenciaModule,
    StkDepositoModule,
    StkPrecioModule,
    BasMonedaModule,
    SysImageModule,
    StkFamiliaModule,
    PedidoModule,
    VtaComprobanteModule,
    MapsModule,
    VtaComprobanteItemModule,
    MailerModule,
    VtaClienteModule,
    // Scheduler para tareas periódicas (expiración de pedidos, etc.)
    ScheduleModule.forRoot(),
    CuponModule,
    CuponUsoModule,
    CntAsientoModule,
    CntMovimientoModule,
    VtaComprobanteAsientoModule,
    VtaCobroModule,
    VtaCobroFacturaModule,
    VtaCobroMedioModule,
    ColorsModule,
    EsperaModule,
    DeliveryConfigModule,
    SeoModule,
    AuthModule,
    TiendaModule,
    StkAtributoModule,
    AdminTaxonomiaModule,
    DevelopmentRoutesModule.register(),
    CheckoutWgV3Module,
    CheckoutWgHttpModule.register(),
    DiscountRuleModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ErpWriteGuard },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
