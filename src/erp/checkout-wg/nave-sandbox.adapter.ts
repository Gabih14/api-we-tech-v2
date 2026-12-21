import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  NaveSandboxPort,
  type AvisoNaveSandbox,
  type PagoNaveCanonico,
} from './nave-sandbox.port';

export type ConsultaNaveSandbox =
  | { tipo: 'OBSERVADO'; dato: PagoNaveCanonico }
  | {
      tipo: 'INCIERTO';
      codigo: 'CONSULTA_NO_CONFIRMADA' | 'RESPUESTA_NO_INTERPRETABLE';
    }
  | { tipo: 'REVISION'; codigo: 'CORRELACION_NO_VERIFICABLE' };
const id = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(v);

/** No HTTP routes/URLs or signature algorithms are guessed by this adapter. */
@Injectable()
export class AdaptadorVerificacionNaveSandbox {
  constructor(private readonly port: NaveSandboxPort) {}

  exigirContrato() {
    if (
      !this.port.contratoConfirmado ||
      !id(this.port.comercioId) ||
      !id(this.port.posId) ||
      this.port.posId.length > 64
    )
      throw new ServiceUnavailableException(
        'Contrato e identidad Nave sandbox no confirmados',
      );
  }

  async autenticar(body: unknown, headers: Readonly<Record<string, string>>) {
    this.exigirContrato();
    let aviso: AvisoNaveSandbox;
    try {
      aviso = await this.port.autenticarNotificacion(body, headers);
    } catch {
      throw new UnauthorizedException('Notificacion Nave no autenticada');
    }
    if (
      !aviso ||
      !/^[a-f0-9-]{36}$/.test(aviso.intentoId) ||
      !id(aviso.solicitudId) ||
      !id(aviso.pagoId)
    )
      throw new UnauthorizedException(
        'Identidad de notificacion no verificable',
      );
    return {
      intentoId: aviso.intentoId,
      solicitudId: aviso.solicitudId,
      pagoId: aviso.pagoId,
    };
  }

  async consultar(
    aviso: AvisoNaveSandbox,
    externalId: string,
  ): Promise<ConsultaNaveSandbox> {
    this.exigirContrato();
    let raw: unknown;
    try {
      raw = await this.port.consultarPago(aviso.solicitudId, aviso.pagoId);
    } catch {
      return { tipo: 'INCIERTO', codigo: 'CONSULTA_NO_CONFIRMADA' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return { tipo: 'INCIERTO', codigo: 'RESPUESTA_NO_INTERPRETABLE' };
    const p = raw as Record<string, unknown>;
    if (
      ![p.pagoId, p.solicitudId, p.comercioId, p.posId].every(id) ||
      typeof p.externalId !== 'string' ||
      typeof p.importeCentavos !== 'string' ||
      !/^(0|[1-9]\d{0,31})$/.test(p.importeCentavos) ||
      typeof p.moneda !== 'string' ||
      !/^[A-Z]{3,16}$/.test(p.moneda) ||
      typeof p.estado !== 'string' ||
      !['APROBADO', 'PENDIENTE', 'RECHAZADO', 'DESCONOCIDO'].includes(
        p.estado,
      ) ||
      (p.tarjeta !== undefined &&
        (typeof p.tarjeta !== 'string' ||
          !['credito', 'debito'].includes(p.tarjeta))) ||
      (p.estado === 'APROBADO' && p.importeCentavos === '0')
    )
      return { tipo: 'INCIERTO', codigo: 'RESPUESTA_NO_INTERPRETABLE' };
    if (
      p.pagoId !== aviso.pagoId ||
      p.solicitudId !== aviso.solicitudId ||
      p.externalId !== externalId ||
      p.comercioId !== this.port.comercioId ||
      p.posId !== this.port.posId
    )
      return { tipo: 'REVISION', codigo: 'CORRELACION_NO_VERIFICABLE' };
    return {
      tipo: 'OBSERVADO',
      dato: {
        pagoId: p.pagoId,
        solicitudId: p.solicitudId,
        externalId,
        comercioId: p.comercioId,
        posId: p.posId,
        estado: p.estado as PagoNaveCanonico['estado'],
        importeCentavos: p.importeCentavos,
        moneda: p.moneda,
        ...(p.tarjeta ? { tarjeta: p.tarjeta as 'credito' | 'debito' } : {}),
      },
    };
  }

  identidadFinanciera(pago: PagoNaveCanonico) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          'NAVE_SANDBOX',
          pago.comercioId,
          pago.posId,
          pago.pagoId,
        ]),
      )
      .digest('hex'); // Stable identity within WG's 64-character limit.
  }
}
