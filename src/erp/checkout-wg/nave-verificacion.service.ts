import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import { CheckoutWgPagoService } from './checkout-wg-pago.service';
import { AdaptadorVerificacionNaveSandbox } from './nave-sandbox.adapter';
import type { AvisoNaveSandbox } from './nave-sandbox.port';
import type { ObservacionNaveCheckoutWg } from './checkout-wg.types';

/** Internal only. No controller, cron or AppModule registration. */
@Injectable()
export class CheckoutWgNaveVerificacionService {
  constructor(
    @InjectDataSource('back') private readonly back: DataSource,
    private readonly pagos: CheckoutWgPagoService,
    private readonly nave: AdaptadorVerificacionNaveSandbox,
  ) {}

  async procesarNotificacion(
    body: unknown,
    headers: Readonly<Record<string, string>>,
  ) {
    const aviso = await this.nave.autenticar(body, headers);
    return this.procesarAviso(aviso);
  }

  /** Internal recovery using persisted references and a trusted buyer context. */
  async reconciliar(propietario: string, intentoId: string, pagoId: string) {
    this.nave.exigirContrato();
    if (
      typeof propietario !== 'string' ||
      !propietario.trim() ||
      propietario !== propietario.trim() ||
      propietario.length > 256
    )
      throw new NotFoundException('Intento no disponible');
    const scope = createHash('sha256')
      .update(JSON.stringify(['titular-checkout-wg', propietario]))
      .digest('hex');
    const row = await this.back.transaction('READ COMMITTED', (m) =>
      m.findOne(CheckoutWgIntento, {
        where: { id: intentoId, ambito_hash: scope },
      }),
    );
    const saved = Object.values(row?.pago?.verificacionesNave ?? {}).find(
      (r) => r.pagoId === pagoId,
    );
    if (!row || !saved)
      throw new NotFoundException('Observacion no disponible');
    return this.procesarAviso({
      intentoId,
      solicitudId: saved.solicitudId,
      pagoId: saved.pagoId,
    });
  }

  private async procesarAviso(aviso: AvisoNaveSandbox) {
    const contexto = await this.back.transaction('READ COMMITTED', (m) =>
      this.contexto(m, aviso),
    );
    const registrar = (
      estado: ObservacionNaveCheckoutWg['estado'],
      codigo: string,
      fondosVerificados = false,
      registroFinancieroId?: string,
    ) =>
      this.observar(aviso, {
        solicitudId: aviso.solicitudId,
        pagoId: aviso.pagoId,
        estado,
        codigo,
        fondosVerificados,
        actualizadoMs: '',
        ...(registroFinancieroId ? { registroFinancieroId } : {}),
      });
    // Durable wakeup before the remote query; a crash never implies rejection.
    await registrar('INCIERTO', 'CONSULTA_PENDIENTE');
    const resultado = await this.nave.consultar(aviso, contexto.externalId);
    if (resultado.tipo !== 'OBSERVADO') {
      const saved = await registrar(
        resultado.tipo === 'REVISION' ? 'REVISION' : 'INCIERTO',
        resultado.codigo,
      );
      return { ack: saved.fondosVerificados, estado: saved.estado };
    }
    const pago = resultado.dato;
    if (pago.estado !== 'APROBADO') {
      const saved = await registrar(
        pago.estado === 'PENDIENTE' ? 'PENDIENTE' : 'REVISION',
        pago.estado === 'DESCONOCIDO'
          ? 'ESTADO_NO_CONFIRMADO'
          : 'SIN_ACREDITACION_CONFIRMADA',
      );
      return { ack: saved.fondosVerificados, estado: saved.estado };
    }
    const identidad = this.nave.identidadFinanciera(pago);
    // Exact captured amount is preserved even if it differs from the quotation.
    // Existing V5 classifies that mismatch as REVISION rather than losing money.
    const registro = await this.pagos.registrarVerificado({
      intentoId: aviso.intentoId,
      externalId: contexto.externalId,
      medio: 'NAVE',
      operacion: identidad,
      referencia: identidad,
      importeCentavos: pago.importeCentavos,
      moneda: pago.moneda,
      ...(pago.importeCentavos !== contexto.totalCentavos
        ? { revisionVerificacion: 'IMPORTE_NO_COINCIDE' as const }
        : {}),
      operacionPreparacion: contexto.operacion,
      ...(pago.tarjeta ? { tarjeta: pago.tarjeta } : {}),
      ...(contexto.vencida ? { fueraDeTermino: true } : {}),
      acreditado: true,
      identidadVerificada: true,
    });
    const mismatch =
      pago.importeCentavos !== contexto.totalCentavos ||
      pago.moneda !== 'ARS' ||
      registro.estado === 'REVISION';
    await registrar(
      mismatch ? 'REVISION' : 'VERIFICADO',
      mismatch ? 'PAGO_VERIFICADO_REQUIERE_REVISION' : 'PAGO_DURABLE',
      true,
      registro.id,
    );
    // Returning ack=true is possible only AFTER the financial transaction commits.
    return {
      ack: true,
      estado: mismatch ? 'REVISION' : 'VERIFICADO',
      registroId: registro.id,
    };
  }

  private async contexto(manager: EntityManager, aviso: AvisoNaveSandbox) {
    const row = await manager.findOne(CheckoutWgIntento, {
      where: { id: aviso.intentoId },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !row ||
      !row.pedido_id ||
      !row.pago?.operacion ||
      row.pago.referencia !== aviso.solicitudId ||
      row.cotizacion.alcance !== 'PRESUPUESTO_V3' ||
      row.cotizacion.alta.pago.medio !== 'NAVE' ||
      !/^test-[a-f0-9]{32}$/.test(row.external_id)
    )
      throw new NotFoundException('Correlacion WG no disponible');
    const [pedido] = await manager.query<
      {
        id: number;
        external_id: string;
        erp_camino: string;
        total_wg_centavos: string | null;
      }[]
    >(
      'SELECT id,external_id,erp_camino,total_wg_centavos FROM pedido WHERE id=? FOR UPDATE',
      [row.pedido_id],
    );
    if (
      !pedido ||
      pedido.erp_camino !== 'WG' ||
      pedido.external_id !== row.external_id ||
      pedido.total_wg_centavos !== row.total_centavos
    )
      throw new NotFoundException('Pedido WG no disponible');
    const [clock] = await manager.query<{ ahora: string }[]>(
      'SELECT CAST(CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED) AS CHAR) AS ahora',
    );
    const now = Number(clock.ahora);
    if (!Number.isSafeInteger(now))
      throw new ConflictException('Reloj back no verificable');
    return {
      row,
      externalId: row.external_id,
      operacion: row.pago.operacion,
      totalCentavos: row.total_centavos,
      now,
      vencida: Number(row.reserva?.venceEnMs) <= now,
    };
  }

  private observar(
    aviso: AvisoNaveSandbox,
    observation: ObservacionNaveCheckoutWg,
  ) {
    return this.back.transaction('READ COMMITTED', async (manager) => {
      const { row, now } = await this.contexto(manager, aviso);
      const key = createHash('sha256')
        .update(JSON.stringify([aviso.solicitudId, aviso.pagoId]))
        .digest('hex');
      const records = row.pago!.verificacionesNave ?? {};
      const previous = records[key];
      if (previous?.fondosVerificados && !observation.fondosVerificados)
        return previous;
      if (!previous && Object.keys(records).length >= 32)
        throw new ConflictException(
          'Observaciones Nave requieren revision manual',
        );
      records[key] = { ...observation, actualizadoMs: String(now) };
      row.pago!.verificacionesNave = records;
      row.actualizado_ms = String(now);
      await manager.save(CheckoutWgIntento, row);
      return records[key];
    });
  }
}
