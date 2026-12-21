import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CheckoutWgReservaModule } from './checkout-wg-reserva.module';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import { CheckoutWgNaveVerificacionService } from './nave-verificacion.service';
import { AdaptadorVerificacionNaveSandbox } from './nave-sandbox.adapter';
import { NaveSandboxDeshabilitado, NaveSandboxPort } from './nave-sandbox.port';

/** Deliberately absent from AppModule and HTTP checkout. No public webhook. */
@Module({
  imports: [
    TypeOrmModule.forFeature([CheckoutWgIntento], 'back'),
    CheckoutWgReservaModule,
  ],
  providers: [
    CheckoutWgNaveVerificacionService,
    AdaptadorVerificacionNaveSandbox,
    { provide: NaveSandboxPort, useClass: NaveSandboxDeshabilitado },
  ],
  exports: [CheckoutWgNaveVerificacionService],
})
export class CheckoutWgNaveSandboxModule {}
