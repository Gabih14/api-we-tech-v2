import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CheckoutWgV3Module } from '../checkout-wg-v3/checkout-wg-v3.module';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgReservaService } from './checkout-wg-reserva.service';
import { CheckoutWgPagoService } from './checkout-wg-pago.service';
import { PagoWgDeshabilitado, PagoWgPort } from './pago-wg.port';
import { ReservaWgDeshabilitada, ReservaWgPort } from './reserva-wg.port';
import { CheckoutWgFinancieroService } from './checkout-wg-financiero.service';
import { CheckoutWgPagoRegistro } from './checkout-wg-financiero.entity';
import {
  CobroFinancieroWgDeshabilitado,
  CobroFinancieroWgPort,
} from './cobro-financiero-wg.port';
import { Pedido } from '../../pedido/entities/pedido.entity';
import { ErpOutbox } from '../outbox/erp-outbox.entity';

/**
 * NO importado por AppModule. Requiere sus tablas en back aislado.
 * Sin controladores ni adaptadores reales de reservas, pagos o cobros.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature(
      [CheckoutWgIntento, CheckoutWgPagoRegistro, Pedido, ErpOutbox],
      'back',
    ),
    CheckoutWgV3Module,
  ],
  providers: [
    CheckoutWgIntentoService,
    CheckoutWgReservaService,
    CheckoutWgPagoService,
    CheckoutWgFinancieroService,
    {
      provide: CobroFinancieroWgPort,
      useClass: CobroFinancieroWgDeshabilitado,
    },
    { provide: ReservaWgPort, useClass: ReservaWgDeshabilitada },
    { provide: PagoWgPort, useClass: PagoWgDeshabilitado },
  ],
  exports: [
    CheckoutWgReservaService,
    CheckoutWgPagoService,
    CheckoutWgFinancieroService,
  ],
})
export class CheckoutWgReservaModule {}
