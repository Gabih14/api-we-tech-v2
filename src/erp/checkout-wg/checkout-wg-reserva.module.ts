import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CheckoutWgV3Module } from '../checkout-wg-v3/checkout-wg-v3.module';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgReservaService } from './checkout-wg-reserva.service';
import { CheckoutWgPagoService } from './checkout-wg-pago.service';
import { PagoWgDeshabilitado, PagoWgPort } from './pago-wg.port';
import { ReservaWgDeshabilitada, ReservaWgPort } from './reserva-wg.port';

/**
 * NO importado por AppModule: la tabla checkout_wg_intento no existe en ninguna
 * base operativa. No declara controladores y su puerto a WG esta deshabilitado.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([CheckoutWgIntento], 'back'),
    CheckoutWgV3Module,
  ],
  providers: [
    CheckoutWgIntentoService,
    CheckoutWgReservaService,
    CheckoutWgPagoService,
    { provide: ReservaWgPort, useClass: ReservaWgDeshabilitada },
    { provide: PagoWgPort, useClass: PagoWgDeshabilitado },
  ],
  exports: [CheckoutWgReservaService, CheckoutWgPagoService],
})
export class CheckoutWgReservaModule {}
