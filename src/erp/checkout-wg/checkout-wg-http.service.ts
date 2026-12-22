import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgReservaService } from './checkout-wg-reserva.service';
import { errorCheckoutWg } from './checkout-wg.errores';
import type { SolicitudIntentoPresupuestoWg } from './checkout-wg.types';

/** Puente HTTP V4. Ningun proveedor de pago se invoca desde este servicio. */
@Injectable()
export class CheckoutWgHttpService {
  constructor(
    private readonly reservas: CheckoutWgReservaService,
    private readonly intentos: CheckoutWgIntentoService,
    private readonly config: ConfigService,
  ) {}

  async confirmar(
    propietario: string,
    clave: string,
    body: SolicitudIntentoPresupuestoWg,
  ) {
    this.exigirEntorno();
    const reserva = await this.reservas.confirmar(propietario, clave, body);
    await this.intentos.materializarPedido(reserva.intentoId, propietario);
    return this.vista(propietario, reserva.intentoId);
  }

  async conciliar(propietario: string, id: string) {
    this.exigirEntorno();
    await this.reservas.conciliar(propietario, id);
    await this.intentos.materializarPedido(id, propietario);
    return this.vista(propietario, id);
  }

  async vista(propietario: string, id: string) {
    this.exigirEntorno();
    const intento = await this.intentos.consultar(id, propietario);
    const reserva = await this.reservas.consultar(propietario, id);
    return { ...reserva, pedidoId: intento.pedidoId };
  }

  private exigirEntorno() {
    if (
      this.config.get('APP_ENV') !== 'test' ||
      this.config.get('CHECKOUT_WG_HTTP_ACTIVO', 'false') !== 'true' ||
      String(this.config.get('ERP_SOLO_LECTURA', 'false')) !== 'true' ||
      String(this.config.get('WG_API_ACTIVA', 'false')) !== 'false' ||
      String(this.config.get('WG_DESPACHO_ACTIVO', 'false')) !== 'false' ||
      String(this.config.get('TIENDA_MANTENIMIENTO', 'false')) !== 'false'
    )
      throw errorCheckoutWg('RECORRIDO_WG_CERRADO');
  }
}
