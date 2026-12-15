import { Injectable } from '@nestjs/common';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import type { ResultadoPreparacionPagoWg } from './checkout-wg.types';
import {
  pagoWgDeshabilitado,
  PagoWgPort,
  type PreparacionPagoWg,
} from './pago-wg.port';

type ReclamoPago = Awaited<
  ReturnType<CheckoutWgIntentoService['iniciarPreparacionPago']>
>;

/**
 * Coordinador aislado V5. Reclama una unica operacion durable del intento V4;
 * nunca registra cobros ni interpreta una preparacion como pago confirmado.
 */
@Injectable()
export class CheckoutWgPagoService {
  constructor(
    private readonly intentos: CheckoutWgIntentoService,
    private readonly proveedor: PagoWgPort,
  ) {}

  async preparar(ambito: string, intentoId: string) {
    this.exigirHabilitado();
    const reclamo = await this.intentos.iniciarPreparacionPago(
      intentoId,
      ambito,
    );
    if (!reclamo.adquirido) return reclamo.intento;
    const resultado = await this.sinExcepcion(() =>
      this.proveedor.preparar(this.solicitud(reclamo)),
    );
    return this.intentos.registrarPreparacionPago(
      intentoId,
      ambito,
      reclamo.token!,
      resultado,
    );
  }

  /** PAGO_INCIERTO solo consulta la misma operacion; nunca vuelve a preparar. */
  async conciliar(ambito: string, intentoId: string) {
    this.exigirHabilitado();
    const reclamo = await this.intentos.iniciarConciliacionPago(
      intentoId,
      ambito,
    );
    if (!reclamo.adquirido) return reclamo.intento;
    const resultado = await this.sinExcepcion(() =>
      this.proveedor.consultar(this.solicitud(reclamo)),
    );
    return this.intentos.registrarPreparacionPago(
      intentoId,
      ambito,
      reclamo.token!,
      resultado,
    );
  }

  private solicitud(reclamo: ReclamoPago): PreparacionPagoWg {
    if (!reclamo.operacion) throw new Error('Operacion de pago no persistida');
    const intento = reclamo.intento;
    const raw = intento.solicitud;
    const medio = 'solicitud' in raw ? raw.solicitud.medio : raw.medio;
    if (!intento.reservaVenceEnMs)
      throw new Error('Reserva vigente no disponible');
    return {
      externalId: intento.externalId,
      operacion: reclamo.operacion,
      medio: medio === 'online' ? 'NAVE' : 'TRANSFERENCIA',
      moneda: 'ARS',
      totalCentavos: intento.cotizacion.totalCentavos,
      reservaVenceEnMs: intento.reservaVenceEnMs,
    };
  }

  private async sinExcepcion(
    accion: () => Promise<ResultadoPreparacionPagoWg>,
  ): Promise<ResultadoPreparacionPagoWg> {
    try {
      return await accion();
    } catch {
      return { tipo: 'INCIERTO' };
    }
  }

  private exigirHabilitado() {
    if (!this.proveedor.habilitado) throw pagoWgDeshabilitado();
  }
}
