import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StkAtributoNodo } from '../../stk-item/entities/stk-atributo-nodo.entity';
import { WgAtributosService } from '../wg/wg-atributos.service';
import { WgCatalogoModule } from '../wg/wg-catalogo.module';
import { BasMonedaModule } from '../../bas-moneda/bas-moneda.module';
import { MapsModule } from '../../maps/maps.module';
import { DeliveryConfigModule } from '../../delivery-config/delivery-config.module';
import { CuponModule } from '../../cupon/cupon.module';
import { CheckoutWgV3Controller } from './checkout-wg-v3.controller';
import { CheckoutWgV3Service } from './checkout-wg-v3.service';
import { DiscountRuleModule } from '../../discount-rules/discount-rule.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([StkAtributoNodo]),
    WgCatalogoModule,
    BasMonedaModule,
    MapsModule,
    DeliveryConfigModule,
    CuponModule,
    DiscountRuleModule,
  ],
  controllers: [CheckoutWgV3Controller],
  providers: [CheckoutWgV3Service, WgAtributosService],
  exports: [CheckoutWgV3Service],
})
export class CheckoutWgV3Module {}
