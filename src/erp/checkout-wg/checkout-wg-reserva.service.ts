import { Injectable } from '@nestjs/common';
import { CheckoutWgV3Service } from '../checkout-wg-v3/checkout-wg-v3.service';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { errorCheckoutWg } from './checkout-wg.errores';
import { normalizarSolicitudPresupuestoWg } from './checkout-wg.presupuesto';
import type {
  EstadoReservaCheckoutWg,
  SolicitudIntentoPresupuestoWg,
} from './checkout-wg.types';
import { reservaWgDeshabilitada, ReservaWgPort } from './reserva-wg.port';

type Intento = Awaited<ReturnType<CheckoutWgIntentoService['consultar']>>;

/**
 * Presupuesto V3 -> intento persistido -> reserva WG. Sin HTTP ni registro en
 * AppModule. No crea Pedido, no mueve stock local y no prepara pagos.
 */
@Injectable()
export class CheckoutWgReservaService {
  constructor(
    private readonly cotizaciones: CheckoutWgV3Service,
    private readonly intentos: CheckoutWgIntentoService,
    private readonly wg: ReservaWgPort,
  ) {}

  /** `propietario` debe salir del contexto de tienda verificado, nunca del body. */
  async confirmar(
    propietario: string,
    clave: string,
    raw: SolicitudIntentoPresupuestoWg,
  ): Promise<EstadoReservaCheckoutWg> {
    return this.confirmarInterno(propietario, clave, raw);
  }

  /** Ensayo controlado: reutiliza el externalId persistido y autorizado. */
  async confirmarPreparado(
    propietario: string,
    clave: string,
    raw: SolicitudIntentoPresupuestoWg,
    externalId: string,
  ): Promise<EstadoReservaCheckoutWg> {
    if (!/^test-[a-f0-9]{32}$/.test(externalId))
      throw errorCheckoutWg('EXTERNAL_ID_PREPARADO_INVALIDO');
    return this.confirmarInterno(propietario, clave, raw, externalId);
  }

  private async confirmarInterno(
    propietario: string,
    clave: string,
    raw: SolicitudIntentoPresupuestoWg,
    externalIdPreparado?: string,
  ): Promise<EstadoReservaCheckoutWg> {
    this.exigirHabilitado();
    const solicitud = normalizarSolicitudPresupuestoWg(raw);
    // El replay va primero: sigue valiendo con la cotizacion vencida o tras reiniciar.
    let intento = await this.intentos.buscarReplay(
      propietario,
      clave,
      solicitud,
    );
    if (
      intento &&
      externalIdPreparado &&
      intento.externalId !== externalIdPreparado
    )
      throw errorCheckoutWg('EXTERNAL_ID_PREPARADO_NO_COINCIDE');
    if (!intento) {
      // Antes de V3: conserva el intentoId aunque la cotizacion haya vencido
      // o el proceso se haya reiniciado (la cotizacion vive en memoria).
      await this.intentos.exigirPresupuestoLibre(
        propietario,
        solicitud,
        externalIdPreparado,
      );
      const presupuesto = await this.cotizaciones.exigirVigente(
        { cotizacionId: raw.cotizacionId, solicitud: raw.solicitud },
        propietario,
      );
      intento = await this.intentos.crearDesdePresupuesto(
        propietario,
        clave,
        solicitud,
        presupuesto,
        externalIdPreparado,
      );
    }
    return this.reservar(intento, propietario);
  }

  /** Solo lectura local: no llama a WG. */
  async consultar(propietario: string, id: string) {
    return this.vista(await this.intentos.consultar(id, propietario));
  }

  /** Reconsulta por externalId una reserva incierta. Nunca reenvia el ALTA. */
  async conciliar(propietario: string, id: string) {
    this.exigirHabilitado();
    const op = await this.intentos.iniciarConciliacionReserva(id, propietario);
    if (!op.token) return this.vista(op.intento);
    const respuesta = await this.sinExcepcion(() =>
      this.wg.consultar(op.intento.externalId),
    );
    return this.vista(
      await this.intentos.registrarReserva(
        id,
        propietario,
        op.token,
        respuesta,
      ),
    );
  }

  private async reservar(intento: Intento, propietario: string) {
    const { cotizacion } = intento;
    if (cotizacion.alcance !== 'PRESUPUESTO_V3')
      throw errorCheckoutWg('INTENTO_NO_RESERVABLE');
    if (intento.estado === 'COTIZADO') {
      await this.intentos.exigirCupoReservaLab(intento.id, propietario);
      await this.wg.autorizar(cotizacion.alta);
    }
    // Solo el ganador del reclamo envia el ALTA, y fuera de la transaccion.
    const op = await this.intentos.iniciarReserva(intento.id, propietario);
    if (!op.token) return this.vista(op.intento);
    const respuesta = await this.sinExcepcion(() =>
      this.wg.reservar(cotizacion.alta),
    );
    return this.vista(
      await this.intentos.registrarReserva(
        intento.id,
        propietario,
        op.token,
        respuesta,
      ),
    );
  }

  /** Una excepcion no prueba que WG no haya recibido el pedido: queda incierto. */
  private async sinExcepcion(
    llamada: () => Promise<RespuestaD2Wg>,
  ): Promise<RespuestaD2Wg> {
    try {
      return await llamada();
    } catch {
      return {};
    }
  }

  private exigirHabilitado() {
    if (!this.wg.habilitado) throw reservaWgDeshabilitada();
  }

  private vista(intento: Intento): EstadoReservaCheckoutWg {
    return {
      version: 2,
      intentoId: intento.id,
      externalId: intento.externalId,
      estado: intento.estado,
      totalCentavos: intento.cotizacion.totalCentavos,
      reserva: {
        confirmada: intento.estado === 'RESERVADO',
        venceEn: intento.reservaVenceEnMs
          ? new Date(Number(intento.reservaVenceEnMs)).toISOString()
          : null,
      },
      error: intento.error,
      compraHabilitada: false,
      puedeCobrar: false,
    };
  }
}
