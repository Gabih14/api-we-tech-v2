import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { Pedido } from '../../pedido/entities/pedido.entity';
import { ErpOutbox, type PayloadOutbox } from '../outbox/erp-outbox.entity';
import { objetoWg } from '../wg/wg-api-error';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { validarExternalIdWg } from '../wg/wg-order.mapper';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import {
  CheckoutWgPagoRegistro,
  type PagoVerificadoCheckoutWg,
} from './checkout-wg-financiero.entity';
import { CobroFinancieroWgPort } from './cobro-financiero-wg.port';
import { evaluarConciliacionCobroWg } from './conciliacion-cobro-wg';
import { pagoWgDeshabilitado } from './pago-wg.port';

const hash = (...values: unknown[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex');
const LEASE_SAFETY_MS = 15_000;
const esV5 = (op: ErpOutbox) => op.accion.startsWith('V5_');
const decimal = (centavos: string) => {
  const n = BigInt(centavos);
  return `${n / 100n}.${String(n % 100n).padStart(2, '0')}`;
};

/** Bandeja financiera interna. Nunca se llama desde POST /pedido NG. */
@Injectable()
export class CheckoutWgFinancieroService {
  constructor(
    @InjectDataSource('back') private readonly back: DataSource,
    private readonly cobros: CobroFinancieroWgPort,
  ) {}

  /** ACK solo despues del COMMIT. No exige reserva vigente ni proveedores activos. */
  async registrarVerificado(raw: PagoVerificadoCheckoutWg) {
    const e = this.normalizar(raw);
    // WG define operacion como unica clave de idempotencia. El medio y el resto
    // del cuerpo son contenido: si cambian, se conserva conflicto y no otro envio.
    const claveOperacion = hash('V5', e.operacion);
    const claveReferencia = hash('V5', e.medio, e.referencia);
    // La identidad UNIQUE no depende del importe. Un contenido distinto conserva
    // una observacion de conflicto, nunca otro pago despachable.
    const id = hash(
      claveOperacion,
      claveReferencia,
      e.intentoId,
      e.externalId,
      e.importeCentavos,
      e.moneda,
      e.tarjeta ?? null,
      e.operacionPreparacion ?? null,
    );
    return this.transaccion(async (manager) => {
      const root = await manager.findOne(CheckoutWgPagoRegistro, {
        where: [
          { clave_operacion: claveOperacion },
          { clave_referencia: claveReferencia },
        ],
        lock: { mode: 'pessimistic_write' },
      });
      let row = await manager.findOne(CheckoutWgPagoRegistro, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) {
        const now = String(await this.ahora(manager));
        row = manager.create(CheckoutWgPagoRegistro, {
          id,
          clave_operacion: root ? null : claveOperacion,
          clave_referencia: root ? null : claveReferencia,
          conflicto_con: root?.id ?? null,
          intento_id: null,
          pedido_id: null,
          outbox_id: null,
          external_id: e.externalId,
          importe_centavos: e.importeCentavos,
          evidencia: e,
          estado: 'REVISION',
          recibido_wg: false,
          ultimo_http: null,
          ultimo_motivo: null,
          creado_ms: now,
          actualizado_ms: now,
        });
        await manager.save(CheckoutWgPagoRegistro, row);
        if (root && root.id !== id) {
          root.estado = 'REVISION';
          root.ultimo_motivo = 'evidencia_financiera_conflictiva';
          root.actualizado_ms = now;
          await manager.save(CheckoutWgPagoRegistro, root);
          if (root.outbox_id !== null) {
            const original = await manager.findOne(ErpOutbox, {
              where: { id: root.outbox_id },
              lock: { mode: 'pessimistic_write' },
            });
            if (original && esV5(original) && original.estado === 'PENDIENTE') {
              original.estado = 'REVISION';
              original.ultimo_motivo = root.ultimo_motivo;
              await manager.save(ErpOutbox, original);
            }
          }
        }
      }
      await this.vincular(manager, row);
      return this.vista(row);
    });
  }

  /** Recupera referencias que aparecieron despues del aviso, sin generar ALTA. */
  async recuperar(id: string) {
    return this.transaccion(async (manager) => {
      const row = await this.fila(manager, id);
      await this.vincular(manager, row);
      return this.vista(row);
    });
  }

  /** Despacho explicito, sin cron. El unico puerto instalado esta deshabilitado. */
  async despachar(id: string) {
    if (!this.cobros.habilitado) throw pagoWgDeshabilitado();
    const maximoEnVueloMs = this.cobros.maximoEnVueloMs;
    if (
      !Number.isSafeInteger(maximoEnVueloMs) ||
      maximoEnVueloMs < 30_000 ||
      maximoEnVueloMs > 180_000
    )
      throw new ServiceUnavailableException({
        code: 'COBRO_WG_CONTRATO_TEMPORAL_INVALIDO',
        message: 'La cota temporal del transporte WG no es segura',
        retryable: false,
      });
    const leaseMs = maximoEnVueloMs + LEASE_SAFETY_MS;
    const token = randomUUID(); // Se conserva tambien si se pierde el ACK de COMMIT.
    const claim = await this.transaccion(async (manager) => {
      const row = await this.fila(manager, id);
      if (row.outbox_id === null) return null;
      const op = await manager.findOne(ErpOutbox, {
        where: { id: row.outbox_id },
        lock: { mode: 'pessimistic_write' },
      });
      const now = await this.ahora(manager);
      if (
        row.estado !== 'REVISION' &&
        op?.token_reclamo === token &&
        op.estado === 'PROCESANDO' &&
        (op.vence_lease?.getTime() ?? 0) > now
      ) {
        return { row, op, token };
      }
      if (
        !op ||
        !esV5(op) ||
        row.estado === 'REVISION' ||
        !['PENDIENTE', 'PROCESANDO'].includes(op.estado) ||
        (op.estado === 'PENDIENTE' && op.proximo_intento.getTime() > now) ||
        (op.estado === 'PROCESANDO' &&
          (op.vence_lease?.getTime() ?? Infinity) > now)
      )
        return null;
      if (op.payload.tipo !== 'COBRO' || !op.payload.cuerpo) return null;
      if (op.estado === 'PROCESANDO' && op.accion === 'V5_ENVIAR')
        op.accion = 'V5_CONCILIAR';
      op.estado = 'PROCESANDO';
      op.token_reclamo = token;
      op.vence_lease = new Date(now + leaseMs);
      op.intentos++;
      await manager.save(ErpOutbox, op);
      return { row, op, token: op.token_reclamo };
    });
    if (!claim) return { adquirido: false };
    let respuesta: RespuestaD2Wg;
    try {
      respuesta =
        claim.op.accion === 'V5_ENVIAR'
          ? await this.cobros.enviar(
              claim.row.external_id,
              claim.op.payload.tipo === 'COBRO'
                ? claim.op.payload.cuerpo!
                : (() => {
                    throw Error();
                  })(),
            )
          : await this.cobros.consultar(
              claim.row.external_id,
              claim.row.evidencia.operacion,
            );
    } catch {
      respuesta = {};
    }
    if (
      !respuesta ||
      typeof respuesta !== 'object' ||
      (respuesta.status !== undefined &&
        (!Number.isInteger(respuesta.status) ||
          respuesta.status < 100 ||
          respuesta.status > 599))
    )
      respuesta = {};
    // COMMIT ambiguo de esta finalizacion se repite con el MISMO token. Nunca
    // repite HTTP; si no puede persistir, el lease obliga a CONSULTAR al reiniciar.
    return this.transaccion(async (manager) => {
      const row = await this.fila(manager, id);
      const op = await manager.findOne(ErpOutbox, {
        where: { id: claim.op.id },
        lock: { mode: 'pessimistic_write' },
      });
      const now = await this.ahora(manager);
      const recibo = objetoWg(objetoWg(op?.detalle)?.checkoutV5);
      if (
        op &&
        op.token_reclamo === null &&
        recibo?.token === claim.token &&
        recibo.hash === hash(respuesta)
      ) {
        return { adquirido: true, persistido: true, ...this.vista(row) };
      }
      if (
        !op ||
        op.token_reclamo !== claim.token ||
        op.estado !== 'PROCESANDO' ||
        (op.vence_lease?.getTime() ?? 0) <= now
      )
        return { adquirido: true, persistido: false };
      const body = objetoWg(respuesta.cuerpo),
        detalle = objetoWg(body?.detalle);
      op.ultimo_http = row.ultimo_http = respuesta.status ?? null;
      op.token_reclamo = null;
      op.vence_lease = null;
      op.proximo_intento = new Date(
        now + Math.min(15_000 * 2 ** Math.min(op.intentos - 1, 6), 900_000),
      );
      if (
        Number.isSafeInteger(respuesta.retryAfterMs) &&
        (respuesta.retryAfterMs ?? 0) >= 0
      )
        op.proximo_intento = new Date(
          Math.max(op.proximo_intento.getTime(), now + respuesta.retryAfterMs!),
        );
      op.detalle = {
        pagoGuardado: detalle?.pagoGuardado === true,
        pagadoSinStock: detalle?.pagadoSinStock === true,
        pagoNoCubre: detalle?.pagoNoCubre === true,
        operacionYaAplicada:
          detalle?.operacionYaAplicada === true ||
          body?.operacionYaAplicada === true,
        checkoutV5: { token: claim.token, hash: hash(respuesta) },
      };
      row.recibido_wg ||=
        detalle?.pagoGuardado === true || detalle?.pagadoSinStock === true;
      if (row.recibido_wg && claim.op.accion === 'V5_ENVIAR') {
        op.accion = 'V5_VERIFICAR';
        if (row.estado !== 'REVISION') row.estado = 'GUARDADO_WG';
      }
      const revision = (motivo: string) => {
        row.estado = 'REVISION';
        op.estado = 'REVISION';
        op.ultimo_motivo = row.ultimo_motivo = motivo;
      };
      const pendiente = (motivo: string) => {
        op.estado = 'PENDIENTE';
        op.ultimo_motivo = row.ultimo_motivo = motivo;
      };
      if (row.estado === 'REVISION') {
        revision(row.ultimo_motivo ?? 'evidencia_financiera_conflictiva');
      } else if (detalle?.pagadoSinStock === true) {
        row.recibido_wg = true;
        revision('pagado_sin_stock');
      } else if (respuesta.status === 404 && detalle?.pagoGuardado === true) {
        row.recibido_wg = true;
        row.estado = 'GUARDADO_WG';
        op.accion = 'V5_VERIFICAR';
        pendiente('pago_guardado_pendiente_de_aplicacion');
      } else if (
        detalle?.pagoNoCubre === true ||
        detalle?.caminoViejo === true
      ) {
        row.recibido_wg ||= detalle?.pagoGuardado === true;
        revision('pago_requiere_revision_en_wg');
      } else if (
        detalle?.operacionYaAplicada === true ||
        body?.operacionYaAplicada === true
      ) {
        revision('operacion_ya_aplicada_con_contenido_distinto');
      } else if (respuesta.status === 423) {
        pendiente('wg_en_mantenimiento'); // Sin limite de intentos que pierda fondos.
      } else if (respuesta.status === 409 && body?.bloqueo === true) {
        pendiente('wg_bloqueo_reintentable');
      } else if (respuesta.status === 401 || respuesta.status === 403) {
        revision('credencial_o_permiso_requiere_revision');
      } else if (respuesta.status === 200) {
        const observacion = evaluarConciliacionCobroWg(
          row.evidencia,
          respuesta,
        );
        if (observacion.tipo === 'APLICADO_CONFIRMADO') {
          row.recibido_wg = true;
          row.estado = 'RECIBIDO_WG';
          op.estado = 'COMPLETADA';
          op.ultimo_motivo = row.ultimo_motivo = observacion.motivo;
        } else if (observacion.motivo === 'identidad_remota_no_verificable') {
          op.accion = 'V5_CONCILIAR';
          if (!row.recibido_wg) row.estado = 'INCIERTO_WG';
          pendiente('respuesta_sin_correspondencia');
        } else if (observacion.tipo === 'REVISION') {
          revision(observacion.motivo);
        } else if (claim.op.accion === 'V5_ENVIAR') {
          row.recibido_wg = true;
          row.estado = 'RECIBIDO_WG';
          op.accion = 'V5_VERIFICAR';
          pendiente('recibido_sin_atribucion_de_aplicacion');
        } else if (row.recibido_wg) {
          row.estado = 'GUARDADO_WG';
          op.accion = 'V5_VERIFICAR';
          pendiente('aplicacion_de_operacion_no_confirmada');
        } else revision('consulta_no_atribuye_la_operacion');
      } else if (
        respuesta.status === undefined ||
        respuesta.status === 408 ||
        respuesta.status === 429 ||
        (respuesta.status ?? 0) >= 500 ||
        ((respuesta.status ?? 0) >= 200 && respuesta.status < 300)
      ) {
        const rechazoSinMutacion =
          respuesta.status === 429 ||
          (respuesta.status === 503 &&
            (body?.ocupado === true || body?.sinBase === true));
        if (claim.op.accion === 'V5_ENVIAR' && !rechazoSinMutacion)
          op.accion = 'V5_CONCILIAR';
        if (respuesta.status === 429)
          op.proximo_intento = new Date(
            Math.max(op.proximo_intento.getTime(), now + 60_000),
          );
        if (!row.recibido_wg) row.estado = 'INCIERTO_WG';
        pendiente('resultado_pendiente_de_conciliacion');
      } else revision('respuesta_financiera_requiere_revision');
      await manager.save(ErpOutbox, op);
      row.actualizado_ms = String(now);
      await manager.save(CheckoutWgPagoRegistro, row);
      return { adquirido: true, persistido: true, ...this.vista(row) };
    });
  }

  private async vincular(manager: EntityManager, row: CheckoutWgPagoRegistro) {
    const e = row.evidencia;
    const intento = await manager.findOne(CheckoutWgIntento, {
      where: { id: e.intentoId },
      lock: { mode: 'pessimistic_write' },
    });
    const pedidos = await manager.find(Pedido, {
      where: { external_id: e.externalId },
    });
    const candidato =
      pedidos.length === 1
        ? await manager.findOne(Pedido, {
            where: { id: pedidos[0].id },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
    const pedido =
      candidato?.erp_camino === 'WG' && candidato.external_id === e.externalId
        ? candidato
        : null;
    let motivo: string | null =
      row.conflicto_con ||
      row.ultimo_motivo === 'evidencia_financiera_conflictiva'
        ? 'evidencia_financiera_conflictiva'
        : !intento || intento.external_id !== e.externalId
          ? 'intento_no_disponible'
          : !e.operacionPreparacion ||
              intento.pago?.operacion !== e.operacionPreparacion
            ? 'preparacion_no_correlacionada'
            : pedidos.length > 1 || (pedidos.length === 1 && !pedido)
              ? 'pedido_no_es_wg_inequivoco'
              : null;
    if (intento && intento.external_id === e.externalId)
      row.intento_id = intento.id;
    if (pedido && (!row.pedido_id || row.pedido_id === pedido.id))
      row.pedido_id = pedido.id;
    else if (row.pedido_id !== null) motivo = 'pedido_no_es_wg_inequivoco';
    const n = BigInt(e.importeCentavos);
    if (e.revisionVerificacion === 'IMPORTE_NO_COINCIDE')
      motivo ??= 'importe_verificado_distinto_de_cotizacion';
    const cuerpo =
      e.moneda === 'ARS' &&
      n <= BigInt(Number.MAX_SAFE_INTEGER) &&
      e.operacion.length <= 64 &&
      (e.medio !== 'NAVE' || e.tarjeta)
        ? {
            medio: e.medio,
            importe: decimal(e.importeCentavos),
            operacion: e.operacion,
            ...(e.tarjeta ? { tarjeta: e.tarjeta } : {}),
          }
        : null;
    if (!cuerpo) motivo ??= 'datos_financieros_no_despachables';
    if (row.outbox_id === null) {
      const clave = hash('WG', 'COBRO', e.operacion),
        clavePago = hash(e.medio, e.referencia);
      const previo = await manager.findOne(ErpOutbox, {
        where: [{ clave }, { clave_pago: clavePago }],
        lock: { mode: 'pessimistic_write' },
      });
      if (previo) motivo ??= 'identidad_financiera_en_otro_flujo';
      const payload: PayloadOutbox = {
        tipo: 'COBRO',
        cuerpo,
        evento: {
          medio: e.medio,
          referencia: e.referencia,
          operacion: e.operacion,
          importeCentavos:
            n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null,
          importeOriginal: decimal(e.importeCentavos),
          moneda: e.moneda,
          tarjeta: e.tarjeta,
          identidadVerificada: true,
          fueraDeTermino: e.fueraDeTermino === true,
        },
      };
      const now = await this.ahora(manager);
      const op = await manager.save(
        ErpOutbox,
        manager.create(ErpOutbox, {
          pedido_id: row.pedido_id,
          external_id: e.externalId,
          erp_camino: 'WG',
          tipo: 'COBRO',
          clave:
            previo || row.conflicto_con ? hash('V5-REVISION', row.id) : clave,
          clave_pago: previo || row.conflicto_con ? null : clavePago,
          hash_payload: hash(payload),
          payload,
          depende_de: previo?.id ?? null,
          estado: motivo ? 'REVISION' : 'PENDIENTE',
          accion: 'V5_ENVIAR',
          intentos: 0,
          proximo_intento: new Date(0),
          vence_lease: null,
          token_reclamo: null,
          ultimo_http: null,
          ultimo_motivo: motivo,
          detalle: null,
          respuesta: null,
          creado: new Date(now),
        }),
      );
      row.outbox_id = op.id;
      row.estado = motivo ? 'REVISION' : 'PENDIENTE_WG';
      row.ultimo_motivo = motivo;
    } else {
      const op = await manager.findOne(ErpOutbox, {
        where: { id: row.outbox_id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!op) throw Error('Outbox financiera faltante');
      if (motivo && ['PENDIENTE', 'PROCESANDO'].includes(op.estado)) {
        row.estado = 'REVISION';
        row.ultimo_motivo = motivo;
        if (op.estado === 'PENDIENTE') {
          op.estado = 'REVISION';
          op.ultimo_motivo = motivo;
        }
      }
      // Solo se recuperan revisiones por referencias ausentes; nunca conflictos,
      // rechazos remotos ni un evento que ya fue enviado/recibido.
      if (
        !motivo &&
        op.estado === 'REVISION' &&
        ['intento_no_disponible', 'preparacion_no_correlacionada'].includes(
          op.ultimo_motivo ?? '',
        )
      ) {
        op.estado = 'PENDIENTE';
        op.ultimo_motivo = null;
        row.estado = 'PENDIENTE_WG';
        row.ultimo_motivo = null;
      }
      op.pedido_id = row.pedido_id;
      await manager.save(ErpOutbox, op);
    }
    if (intento && row.intento_id === intento.id) {
      intento.estado = 'REVISION';
      intento.error = { codigo: 'PAGO_VERIFICADO_PENDIENTE_WG' };
      intento.actualizado_ms = String(await this.ahora(manager));
      await manager.save(CheckoutWgIntento, intento);
    }
    row.actualizado_ms = String(await this.ahora(manager));
    await manager.save(CheckoutWgPagoRegistro, row);
  }

  private normalizar(raw: PagoVerificadoCheckoutWg): PagoVerificadoCheckoutWg {
    if (
      !raw ||
      raw.acreditado !== true ||
      raw.identidadVerificada !== true ||
      typeof raw.intentoId !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(raw.intentoId) ||
      !['NAVE', 'TRANSFERENCIA'].includes(raw.medio) ||
      typeof raw.importeCentavos !== 'string' ||
      !/^[1-9]\d{0,31}$/.test(raw.importeCentavos) ||
      typeof raw.moneda !== 'string' ||
      !/^[A-Z]{3,16}$/.test(raw.moneda) ||
      typeof raw.operacion !== 'string' ||
      !/^[A-Za-z0-9._:-]{1,64}$/.test(raw.operacion) ||
      typeof raw.referencia !== 'string' ||
      !/^[A-Za-z0-9._:-]{1,256}$/.test(raw.referencia) ||
      (raw.tarjeta !== undefined &&
        !['debito', 'credito'].includes(raw.tarjeta)) ||
      (raw.revisionVerificacion !== undefined &&
        raw.revisionVerificacion !== 'IMPORTE_NO_COINCIDE') ||
      (raw.operacionPreparacion !== undefined &&
        (typeof raw.operacionPreparacion !== 'string' ||
          !/^[A-Za-z0-9._:-]{1,128}$/.test(raw.operacionPreparacion)))
    )
      throw new BadRequestException(
        'Evidencia financiera verificada incompleta',
      );
    try {
      validarExternalIdWg(raw.externalId);
    } catch {
      throw new BadRequestException('ExternalId financiero invalido');
    }
    return {
      intentoId: raw.intentoId,
      externalId: raw.externalId,
      medio: raw.medio,
      operacion: raw.operacion,
      referencia: raw.referencia,
      importeCentavos: raw.importeCentavos,
      moneda: raw.moneda,
      ...(raw.tarjeta ? { tarjeta: raw.tarjeta } : {}),
      ...(raw.operacionPreparacion
        ? { operacionPreparacion: raw.operacionPreparacion }
        : {}),
      ...(raw.fueraDeTermino ? { fueraDeTermino: true } : {}),
      ...(raw.revisionVerificacion
        ? { revisionVerificacion: raw.revisionVerificacion }
        : {}),
      acreditado: true,
      identidadVerificada: true,
    };
  }
  private async fila(manager: EntityManager, id: string) {
    if (!/^[a-f0-9]{64}$/.test(id))
      throw new NotFoundException('Pago no disponible');
    const row = await manager.findOne(CheckoutWgPagoRegistro, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!row) throw new NotFoundException('Pago no disponible');
    return row;
  }
  private async ahora(manager: EntityManager): Promise<number> {
    const [row] = await manager.query<{ ahora: string }[]>(
      'SELECT CAST(CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED) AS CHAR) AS ahora',
    );
    if (
      !/^\d{1,16}$/.test(String(row?.ahora)) ||
      !Number.isSafeInteger(Number(row.ahora))
    )
      throw Error('Reloj back no verificable');
    return Number(row.ahora);
  }
  private async transaccion<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    for (let intento = 0; intento < 3; intento++) {
      try {
        return await this.back.transaction('READ COMMITTED', work);
      } catch (error) {
        if (
          error instanceof BadRequestException ||
          error instanceof NotFoundException
        )
          throw error;
      }
    }
    throw new ServiceUnavailableException({
      code: 'PAGO_WG_PERSISTENCIA_NO_CONFIRMADA',
      message:
        'No se pudo confirmar el registro financiero; reintentar con la misma identidad',
      retryable: true,
    });
  }
  private vista(row: CheckoutWgPagoRegistro) {
    return {
      id: row.id,
      estado: row.estado,
      intentoId: row.intento_id,
      pedidoId: row.pedido_id,
      outboxId: row.outbox_id,
      recibidoPorWg: row.recibido_wg,
      aplicadoConfirmado: row.ultimo_motivo === 'operacion_aplicada_confirmada',
      ultimoHttp: row.ultimo_http,
      motivo: row.ultimo_motivo,
    };
  }
}
