import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgPagoService } from './checkout-wg-pago.service';

@Injectable()
export class CheckoutWgPagoHttpService {
  constructor(
    private readonly pagos: CheckoutWgPagoService,
    private readonly intentos: CheckoutWgIntentoService,
    private readonly config: ConfigService,
  ) {}

  async preparar(propietario: string, intentoId: string) {
    this.exigirEntorno();
    await this.pagos.preparar(propietario, intentoId);
    return this.intentos.preparacionPago(intentoId, propietario);
  }

  async conciliar(propietario: string, intentoId: string) {
    this.exigirEntorno();
    await this.pagos.conciliar(propietario, intentoId);
    return this.intentos.preparacionPago(intentoId, propietario);
  }

  consultar(propietario: string, intentoId: string) {
    this.exigirEntorno();
    return this.intentos.preparacionPago(intentoId, propietario);
  }

  private exigirEntorno() {
    if (
      this.config.get('APP_ENV') !== 'test' ||
      this.config.get('CHECKOUT_WG_HTTP_ACTIVO', 'false') !== 'true' ||
      this.config.get('CHECKOUT_WG_NAVE_SANDBOX_ACTIVO', 'false') !== 'true' ||
      String(this.config.get('ERP_SOLO_LECTURA', 'false')) !== 'true' ||
      String(this.config.get('WG_API_ACTIVA', 'false')) !== 'false' ||
      String(this.config.get('WG_DESPACHO_ACTIVO', 'false')) !== 'false'
    )
      throw new ServiceUnavailableException('Preparacion Nave WG cerrada');
  }
}
