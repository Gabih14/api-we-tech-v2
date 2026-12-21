import {
  Injectable,
  ConflictException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CheckoutWgFinancieroService } from './checkout-wg-financiero.service';
import type { PagoVerificadoCheckoutWg } from './checkout-wg-financiero.entity';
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
 * La preparacion nunca acredita fondos. Una entrada interna distinta registra
 * exclusivamente evidencias acreditadas por un futuro verificador de confianza.
 */
@Injectable()
export class CheckoutWgPagoService {
  constructor(
    private readonly intentos: CheckoutWgIntentoService,
    private readonly proveedor: PagoWgPort,
    @Optional() private readonly financiero?: CheckoutWgFinancieroService,
  ) {}

  /** El futuro verificador invoca esto despues de acreditar el pago, aun en mantenimiento. */
  registrarVerificado(evidencia: PagoVerificadoCheckoutWg) {
    if (!this.financiero)
      throw new ServiceUnavailableException(
        'Persistencia financiera WG no configurada',
      );
    return this.financiero.registrarVerificado(evidencia);
  }

  async preparar(ambito: string, intentoId: string) {
    this.exigirHabilitado();
    const actual = await this.intentos.consultar(intentoId, ambito);
    if (!Number.isSafeInteger(actual.pedidoId) || (actual.pedidoId ?? 0) <= 0)
      throw new ConflictException('Pedido WG local no materializado');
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
    if (!Number.isSafeInteger(intento.pedidoId) || (intento.pedidoId ?? 0) <= 0)
      throw new ConflictException('Pedido WG local no materializado');
    const raw = intento.solicitud;
    const medio = 'solicitud' in raw ? raw.solicitud.medio : raw.medio;
    if (!intento.reservaVenceEnMs)
      throw new Error('Reserva vigente no disponible');
    const solicitud: PreparacionPagoWg = {
      externalId: intento.externalId,
      operacion: reclamo.operacion,
      medio: medio === 'online' ? 'NAVE' : 'TRANSFERENCIA',
      moneda: 'ARS',
      totalCentavos: intento.cotizacion.totalCentavos,
      reservaVenceEnMs: intento.reservaVenceEnMs,
    };
    if (solicitud.medio === 'NAVE')
      solicitud.nave = this.datosNave(reclamo);
    return solicitud;
  }

  private datosNave(reclamo: ReclamoPago): NonNullable<PreparacionPagoWg['nave']> {
    const intento = reclamo.intento;
    const cotizacion = intento.cotizacion;
    if (cotizacion.alcance !== 'PRESUPUESTO_V3')
      throw new ConflictException('Preparacion Nave requiere presupuesto V3');
    const alta = cotizacion.alta;
    if (alta.envio.costo !== '0.00' || alta.items.some((item) => item.ajuste !== 0))
      throw new ConflictException(
        'Nave v4.0.1 no tiene un mapeo confirmado para ajustes o envio',
      );
    const centavos = (value: string) => {
      const match = /^(0|[1-9]\d{0,29})(?:\.(\d{1,2}))?$/.exec(value);
      if (!match)
        throw new ConflictException('Precio Nave no representable exactamente');
      return (
        BigInt(match[1]) * 100n +
        BigInt((match[2] ?? '').padEnd(2, '0'))
      ).toString();
    };
    const productos = alta.items.map((item) => ({
      id: item.item,
      nombre: item.item,
      descripcion: item.item,
      cantidad: item.cantidad,
      precioUnitarioCentavos: centavos(item.precio),
    }));
    const suma = productos.reduce(
      (total, item) =>
        total + BigInt(item.precioUnitarioCentavos) * BigInt(item.cantidad),
      0n,
    );
    if (suma.toString() !== intento.cotizacion.totalCentavos)
      throw new ConflictException('Productos Nave no reproducen el total');
    const cliente = alta.cliente;
    const documento = cliente.cuit
      ? { tipo: 'CUIT' as const, numero: cliente.cuit }
      : cliente.dni
        ? { tipo: 'DNI' as const, numero: cliente.dni }
        : null;
    if (!documento || !cliente.email || !cliente.razonSocial)
      throw new ConflictException('Comprador Nave incompleto');
    return {
      productos,
      comprador: {
        usuarioId: cliente.email,
        tipoDocumento: documento.tipo,
        numeroDocumento: documento.numero,
        email: cliente.email,
        nombre: cliente.razonSocial,
        telefono: cliente.telefono ?? 'N/A',
        domicilio: {
          calle1: cliente.domicilio ?? 'N/A',
          calle2: 'N/A',
          ciudad: cliente.localidad ?? 'N/A',
          region: cliente.provincia ?? 'N/A',
          pais: 'AR',
          codigoPostal: 'N/A',
        },
      },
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
