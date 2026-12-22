import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { mapearPedidoD2Wg } from '../wg/wg-d2.mapper';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { objetoWg } from '../wg/wg-api-error';
import type { CotizacionWgV3 } from '../checkout-wg-v3/checkout-wg-v3.types';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import { errorCheckoutWg } from './checkout-wg.errores';
import {
  exigirCupoLibre,
  LIMITE_RESERVA_LAB,
  type LimiteReservaLab,
  ocuparCupo,
} from './reserva-lab.limite';
import {
  cotizarCheckoutWg,
  instanteReservaWg,
  normalizarSolicitudCheckoutWg,
} from './checkout-wg.quote';
import { congelarPresupuestoWg } from './checkout-wg.presupuesto';
import type {
  EstadoIntentoCheckoutWg,
  OperacionLocalCheckoutWg,
  ResultadoPreparacionPagoWg,
  SnapshotPreciosCheckoutWg,
  SolicitudIntentoCheckoutWg,
  SolicitudIntentoPresupuestoWg,
} from './checkout-wg.types';

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((k) => value[k] !== undefined)
        .map((k) => [k, stable(value[k])]),
    );
  return value;
}
const hash = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');
const conflicto = (): never => {
  throw errorCheckoutWg('TRANSICION_NO_PERMITIDA');
};
const LEASE_MS = 30000;

/** Preparacion interna aislada. NO HTTP, NO Pedido/NG/outbox, NO providers en AppModule. */
@Injectable()
export class CheckoutWgIntentoService {
  constructor(
    @InjectDataSource('back') private readonly back: DataSource,
    /** Solo laboratorio; ausente = sin limite (por defecto). */
    @Optional()
    @Inject(LIMITE_RESERVA_LAB)
    private readonly limiteLab?: LimiteReservaLab | null,
  ) {}

  /**
   * Control previo, solo lectura: si el cupo de laboratorio ya es de otro
   * intento, corta antes de contactar a WG. El control autoritativo esta en
   * el reclamo del ALTA.
   */
  async exigirCupoReservaLab(id: string, ambito: string) {
    const limite = this.limiteLab;
    if (!limite) return;
    const intento = await this.consultar(id, ambito);
    await this.back.transaction((manager) =>
      exigirCupoLibre(manager, limite, intento.id),
    );
  }

  async crear(
    ambito: string,
    clave: string,
    raw: SolicitudIntentoCheckoutWg,
    snapshot: SnapshotPreciosCheckoutWg,
  ) {
    const solicitud = normalizarSolicitudCheckoutWg(raw);
    return this.guardar(
      ambito,
      clave,
      solicitud,
      'test-' + randomUUID().replaceAll('-', ''),
      (now) => cotizarCheckoutWg(solicitud, snapshot, now),
    );
  }

  /**
   * Congela un presupuesto V3 ya revalidado por CheckoutWgV3Service. externalId
   * deriva de la cotizacion: su UNIQUE impide dos reservas del mismo presupuesto,
   * aunque lleguen con claves distintas.
   */
  async crearDesdePresupuesto(
    ambito: string,
    clave: string,
    solicitud: SolicitudIntentoPresupuestoWg,
    presupuesto: CotizacionWgV3,
    externalIdPreparado?: string,
  ) {
    const externalId = this.externalIdDe(solicitud, externalIdPreparado);
    return this.guardar(ambito, clave, solicitud, externalId, (now) =>
      congelarPresupuestoWg(solicitud, presupuesto, externalId, now),
    );
  }

  /**
   * Corre ANTES de revalidar la cotizacion V3 (en memoria: vence y no sobrevive
   * a un reinicio). Un presupuesto ya usado por este titular responde
   * COTIZACION_YA_UTILIZADA con su intentoId aunque la cotizacion haya vencido.
   * Si lo uso otro titular no responde nada: V3 contesta 404 sin revelar el uso.
   */
  async exigirPresupuestoLibre(
    ambito: string,
    solicitud: SolicitudIntentoPresupuestoWg,
    externalIdPreparado?: string,
  ) {
    const scope = this.ambito(ambito);
    const externalId = this.externalIdDe(solicitud, externalIdPreparado);
    const usado = await this.back.transaction((manager) =>
      manager.findOneBy(CheckoutWgIntento, { external_id: externalId }),
    );
    if (usado?.ambito_hash === scope) this.presupuestoUsado(usado, scope);
  }

  private externalIdDe(
    solicitud: SolicitudIntentoPresupuestoWg,
    externalIdPreparado?: string,
  ) {
    const externalId =
      externalIdPreparado ??
      'test-' + solicitud.cotizacionId.replaceAll('-', '');
    if (!/^test-[a-f0-9]{32}$/.test(externalId))
      throw errorCheckoutWg('EXTERNAL_ID_PREPARADO_INVALIDO');
    return externalId;
  }

  /** intentoId solo para el mismo titular: nunca revela intentos ajenos. */
  private presupuestoUsado(usado: CheckoutWgIntento, scope: string): never {
    throw errorCheckoutWg(
      'COTIZACION_YA_UTILIZADA',
      usado.ambito_hash === scope ? { intentoId: usado.id } : undefined,
    );
  }

  /** Intento ya creado con esta clave y contenido; null si la clave no se uso. */
  async buscarReplay(
    ambito: string,
    clave: string,
    solicitud: SolicitudIntentoPresupuestoWg,
  ) {
    const { key, replay } = this.identidad(ambito, clave, solicitud);
    const row = await this.back.transaction((manager) =>
      manager.findOneBy(CheckoutWgIntento, { clave_hash: key }),
    );
    if (!row) return null;
    replay(row);
    return this.consultar(row.id, ambito);
  }

  private identidad(
    ambito: string,
    clave: string,
    solicitud: CheckoutWgIntento['solicitud'],
  ) {
    const scope = this.ambito(ambito);
    if (typeof clave !== 'string' || !/^[A-Za-z0-9._:-]{16,128}$/.test(clave))
      throw errorCheckoutWg('CLAVE_INTENTO_INVALIDA');
    const fingerprint = hash(solicitud);
    return {
      scope,
      fingerprint,
      key: hash(['checkout-wg-v1', scope, clave]),
      replay: (row: CheckoutWgIntento) => {
        if (row.ambito_hash !== scope || row.solicitud_hash !== fingerprint)
          throw errorCheckoutWg('CLAVE_INTENTO_REUTILIZADA');
      },
    };
  }

  private async guardar(
    ambito: string,
    clave: string,
    solicitud: CheckoutWgIntento['solicitud'],
    externalId: string,
    cotizar: (now: number) => CheckoutWgIntento['cotizacion'],
  ) {
    const { scope, fingerprint, key, replay } = this.identidad(
      ambito,
      clave,
      solicitud,
    );
    for (let intento = 0; intento < 3; intento++) {
      try {
        return await this.back.transaction(async (manager) => {
          let row = await manager.findOneBy(CheckoutWgIntento, {
            clave_hash: key,
          });
          const now = await this.ahora(manager);
          if (row) {
            // Volver a leer bajo lock antes de expirar o devolver estado.
            row = await manager.findOneOrFail(CheckoutWgIntento, {
              where: { id: row.id, ambito_hash: scope },
              lock: { mode: 'pessimistic_write' },
            });
            replay(row);
            this.expirar(row, now);
          } else {
            const usado = await manager.findOneBy(CheckoutWgIntento, {
              external_id: externalId,
            });
            if (usado) this.presupuestoUsado(usado, scope);
            const cotizacion = cotizar(now);
            row = manager.create(CheckoutWgIntento, {
              id: randomUUID(),
              ambito_hash: scope,
              clave_hash: key,
              solicitud_hash: fingerprint,
              external_id: externalId,
              estado: 'COTIZADO',
              solicitud,
              cotizacion,
              total_centavos: cotizacion.totalCentavos,
              reserva: null,
              pago: null,
              error: null,
              creado_ms: String(now),
              actualizado_ms: String(now),
            });
          }
          row.actualizado_ms = String(now);
          await manager.save(CheckoutWgIntento, row);
          return this.vista(row);
        });
      } catch (error) {
        const code = (error as { code?: string }).code;
        // Reintentos exclusivamente locales, sin efectos remotos; UNIQUE arbitra inserciones concurrentes.
        if (
          intento < 2 &&
          ['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(
            code ?? '',
          )
        )
          continue;
        throw error;
      }
    }
    return conflicto();
  }

  consultar(id: string, ambito: string) {
    return this.operar(id, ambito, () => undefined);
  }

  /** Insertar pedido y enlazarlo al intento es una sola transaccion en back.
   * El ALTA remoto ya fue registrado: si esto falla, el replay solo repara back.
   */
  materializarPedido(id: string, ambito: string) {
    return this.operar(id, ambito, async (row, _now, manager) => {
      if (row.pedido_id != null) return;
      if (row.estado !== 'RESERVADO') return;
      if (row.cotizacion.alcance !== 'PRESUPUESTO_V3') conflicto();
      const cotizacion = row.cotizacion;
      if (cotizacion.alcance !== 'PRESUPUESTO_V3') return;
      const alta = cotizacion.alta;
      // No adoptar un pedido ajeno/NG con un externalId coincidente.
      const existentes = await manager.query<{ id: number }[]>(
        'SELECT id FROM pedido WHERE external_id = ? LIMIT 1',
        [row.external_id],
      );
      if (existentes.length)
        throw errorCheckoutWg('PEDIDO_LOCAL_SIN_VINCULO', {
          intentoId: row.id,
        });
      const cliente = alta.cliente;
      const resultado = await manager.query<{ insertId: number }>(
        `INSERT INTO pedido
         (external_id, erp_camino, consumidor_hash, cliente_cuit, cliente_nombre,
          cliente_mail, total, total_wg_centavos, estado, metodo_pago,
          delivery_method, cliente_direccion)
         VALUES (?, 'WG', ?, ?, ?, ?, NULL, ?, 'PENDIENTE', ?, ?, ?)`,
        [
          row.external_id,
          ambito,
          cliente.cuit ?? cliente.dni ?? '',
          cliente.razonSocial ?? '',
          cliente.email ?? '',
          row.total_centavos,
          alta.pago.medio === 'NAVE' ? 'online' : 'transfer',
          alta.envio.modo === 'retira' ? 'pickup' : 'shipping',
          alta.envio.direccion,
        ],
      );
      if (!Number.isSafeInteger(resultado.insertId) || resultado.insertId <= 0)
        throw errorCheckoutWg('PEDIDO_LOCAL_NO_VERIFICABLE', {
          intentoId: row.id,
        });
      row.pedido_id = resultado.insertId;
    });
  }
  iniciarReserva(id: string, ambito: string) {
    return this.reclamar(id, ambito, 'reserva', false);
  }
  iniciarConciliacionReserva(id: string, ambito: string) {
    return this.reclamar(id, ambito, 'reserva', true);
  }
  iniciarPreparacionPago(id: string, ambito: string) {
    return this.reclamar(id, ambito, 'pago', false);
  }
  iniciarConciliacionPago(id: string, ambito: string) {
    return this.reclamar(id, ambito, 'pago', true);
  }

  /** Registra evidencia del futuro adaptador. No envía ALTA ni consulta WG. */
  registrarReserva(
    id: string,
    ambito: string,
    token: string,
    respuesta: RespuestaD2Wg,
  ) {
    return this.operar(id, ambito, (row, now) => {
      const op = row.reserva;
      if (!this.aceptar(op, token, respuesta)) return;
      if (!['RESERVANDO', 'RESERVA_INCIERTA'].includes(row.estado)) conflicto();
      op!.resultadoHash = hash(respuesta);
      op!.leaseHastaMs = '0';
      const body = objetoWg(respuesta.cuerpo),
        detail = objetoWg(body?.detalle);
      if (respuesta.status !== 200) {
        const rechazo =
          respuesta.status === 422 &&
          detail?.noHay === true &&
          !detail.pagoGuardado &&
          !detail.pagadoSinStock &&
          !detail.pagoNoCubre;
        const revision =
          detail?.caminoViejo === true ||
          detail?.pagoGuardado === true ||
          detail?.pagadoSinStock === true ||
          detail?.pagoNoCubre === true ||
          [401, 403, 409, 423].includes(respuesta.status ?? 0);
        row.estado = revision
          ? 'REVISION'
          : rechazo
            ? 'RESERVA_RECHAZADA'
            : 'RESERVA_INCIERTA';
        row.error = {
          codigo: revision
            ? 'CONTRATO_EN_REVISION'
            : rechazo
              ? 'RESERVA_RECHAZADA'
              : 'RESERVA_NO_CONFIRMADA',
          ...(typeof respuesta.status === 'number' &&
          Number.isInteger(respuesta.status) &&
          respuesta.status >= 100 &&
          respuesta.status <= 599
            ? { http: respuesta.status }
            : {}),
        };
        return;
      }
      const mapped = mapearPedidoD2Wg(respuesta.cuerpo, {
        externalId: row.external_id,
        erpCaminoLocal: 'WG',
      });
      if (
        mapped.tipo !== 'VALIDO' ||
        mapped.dato.ambito !== 'WG' ||
        mapped.dato.estado.estado !== 'VALIDO'
      ) {
        row.estado = 'REVISION';
        row.error = { codigo: 'CONTRATO_EN_REVISION' };
        return;
      }
      const remote = mapped.dato,
        estado = remote.estado;
      if (estado.estado !== 'VALIDO') return conflicto();
      op!.estadoRemoto = estado.valor;
      if (estado.valor === 'recibido') {
        row.estado = 'RESERVA_INCIERTA';
        row.error = { codigo: 'RESERVA_NO_CONFIRMADA' };
        return;
      }
      const vence =
        remote.reserva.vence.estado === 'VALIDO'
          ? instanteReservaWg(remote.reserva.vence.valor)
          : undefined;
      if (
        estado.valor !== 'reservado' ||
        vence === undefined ||
        (remote.reserva.pagoAVerificar.estado === 'VALIDO' &&
          remote.reserva.pagoAVerificar.valor) ||
        remote.factura.estado === 'VALIDO' ||
        remote.cobro.estado === 'VALIDO'
      ) {
        row.estado = 'REVISION';
        row.error = { codigo: 'CONTRATO_EN_REVISION' };
        return;
      }
      op!.venceEnMs = String(vence);
      const vencida =
        vence <= now ||
        (remote.reserva.vencida.estado === 'VALIDO' &&
          remote.reserva.vencida.valor);
      row.estado = vencida ? 'VENCIDO' : 'RESERVADO';
      row.error = vencida ? { codigo: 'VENCIMIENTO' } : null;
    });
  }

  /** PREPARADO significa intención/instrucciones preparables, nunca pago acreditado. */
  registrarPreparacionPago(
    id: string,
    ambito: string,
    token: string,
    resultado: ResultadoPreparacionPagoWg,
  ) {
    if (
      !resultado ||
      !['PREPARADO', 'INCIERTO', 'RECHAZADO_VERIFICADO'].includes(
        resultado.tipo,
      ) ||
      (resultado.tipo === 'PREPARADO' &&
        (typeof resultado.referencia !== 'string' ||
          !/^[A-Za-z0-9._:-]{1,128}$/.test(resultado.referencia)))
    )
      throw errorCheckoutWg('RESULTADO_PAGO_INVALIDO');
    return this.operar(id, ambito, (row, now) => {
      if (!this.aceptar(row.pago, token, resultado)) return;
      if (!['INICIANDO_PAGO', 'PAGO_INCIERTO'].includes(row.estado))
        conflicto();
      row.pago!.resultadoHash = hash(resultado);
      row.pago!.leaseHastaMs = '0';
      if (resultado.tipo === 'PREPARADO') {
        row.pago!.referencia = resultado.referencia;
        row.estado = this.reservaVigente(row, now)
          ? 'PAGO_PREPARADO'
          : 'REVISION';
        row.error =
          row.estado === 'REVISION' ? { codigo: 'VENCIMIENTO' } : null;
      } else {
        row.estado =
          resultado.tipo === 'INCIERTO' ? 'PAGO_INCIERTO' : 'REVISION';
        row.error = {
          codigo:
            resultado.tipo === 'INCIERTO'
              ? 'RESULTADO_INCIERTO'
              : 'PAGO_RECHAZADO',
        };
      }
    });
  }

  private async reclamar(
    id: string,
    ambito: string,
    campo: 'reserva' | 'pago',
    consulta: boolean,
  ) {
    let token: string | undefined;
    let operacion: string | undefined;
    const intento = await this.operar(id, ambito, async (row, now, manager) => {
      const esperado: EstadoIntentoCheckoutWg =
        campo === 'reserva'
          ? consulta
            ? 'RESERVA_INCIERTA'
            : 'COTIZADO'
          : consulta
            ? 'PAGO_INCIERTO'
            : 'RESERVADO';
      if (row.estado !== esperado) return;
      if (row[campo] && Number(row[campo]!.leaseHastaMs) > now) return;
      if (campo === 'pago' && !consulta && !this.reservaVigente(row, now))
        return;
      // Un ALTA nuevo consume el cupo de laboratorio en esta misma transaccion.
      // Si no se puede ocupar, se lanza y el intento sigue COTIZADO.
      if (campo === 'reserva' && !consulta && this.limiteLab)
        await ocuparCupo(manager, this.limiteLab, row, now);
      token = randomUUID();
      const anteriorPago = campo === 'pago' ? row.pago : null;
      operacion =
        campo === 'pago'
          ? (anteriorPago?.operacion ?? randomUUID())
          : undefined;
      row[campo] = {
        token,
        modo: consulta ? 'CONSULTA' : campo === 'reserva' ? 'ALTA' : 'PREPARAR',
        leaseHastaMs: String(now + LEASE_MS),
        resultadoHash: null,
        ...(operacion ? { operacion } : {}),
        ...(anteriorPago?.referencia
          ? { referencia: anteriorPago.referencia }
          : {}),
        ...(anteriorPago?.verificacionesNave
          ? { verificacionesNave: anteriorPago.verificacionesNave }
          : {}),
      };
      if (!consulta)
        row.estado = campo === 'reserva' ? 'RESERVANDO' : 'INICIANDO_PAGO';
      row.error = null;
    });
    return {
      adquirido: token !== undefined,
      ...(token ? { token } : {}),
      ...(operacion ? { operacion } : {}),
      intento,
    };
  }

  private aceptar(
    op: OperacionLocalCheckoutWg | null,
    token: string,
    resultado: unknown,
  ): boolean {
    if (!op || op.token !== token) return false; // Respuesta de generación anterior no modifica el estado.
    if (op.resultadoHash === hash(resultado)) return false;
    if (op.resultadoHash !== null) conflicto(); // Otro resultado exige nueva conciliación, no sobrescritura.
    return true;
  }
  private async operar(
    id: string,
    ambito: string,
    work: (
      row: CheckoutWgIntento,
      now: number,
      manager: EntityManager,
    ) => void | Promise<void>,
  ) {
    const scope = this.ambito(ambito);
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id))
      throw errorCheckoutWg('INTENTO_NO_DISPONIBLE');
    return this.back.transaction(async (manager) => {
      const row = await manager.findOne(CheckoutWgIntento, {
        where: { id, ambito_hash: scope },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw errorCheckoutWg('INTENTO_NO_DISPONIBLE');
      const now = await this.ahora(manager);
      this.expirar(row, now);
      await work(row, now, manager);
      row.actualizado_ms = String(now);
      await manager.save(CheckoutWgIntento, row);
      return this.vista(row);
    });
  }
  private reservaVigente(row: CheckoutWgIntento, now: number) {
    return (
      row.reserva?.estadoRemoto === 'reservado' &&
      Number(row.reserva.venceEnMs) > now
    );
  }
  private expirar(row: CheckoutWgIntento, now: number) {
    if (
      row.estado === 'COTIZADO' &&
      Number(row.cotizacion.vigenteHastaMs) <= now
    ) {
      row.estado = 'VENCIDO';
      row.error = { codigo: 'VENCIMIENTO' };
    } else if (
      row.estado === 'RESERVANDO' &&
      Number(row.reserva?.leaseHastaMs) <= now
    ) {
      row.estado = 'RESERVA_INCIERTA';
      row.error = { codigo: 'RESULTADO_INCIERTO' };
    } else if (row.estado === 'RESERVADO' && !this.reservaVigente(row, now)) {
      row.estado = 'VENCIDO';
      row.error = { codigo: 'VENCIMIENTO' };
    } else if (
      row.estado === 'INICIANDO_PAGO' &&
      (Number(row.pago?.leaseHastaMs) <= now || !this.reservaVigente(row, now))
    ) {
      row.estado = 'PAGO_INCIERTO';
      row.error = { codigo: 'RESULTADO_INCIERTO' };
    } else if (
      row.estado === 'PAGO_PREPARADO' &&
      !this.reservaVigente(row, now)
    ) {
      row.estado = 'REVISION';
      row.error = { codigo: 'VENCIMIENTO' };
    }
  }
  private vista(row: CheckoutWgIntento) {
    // No expone claves, tokens de operación, URL Nave, instrucciones bancarias ni respuestas crudas.
    return structuredClone({
      id: row.id,
      externalId: row.external_id,
      pedidoId: row.pedido_id ?? null,
      estado: row.estado,
      solicitud: row.solicitud,
      cotizacion: row.cotizacion,
      error: row.error,
      reservaVenceEnMs: row.reserva?.venceEnMs ?? null,
      referenciaPago: row.pago?.referencia ?? null,
    });
  }
  private ambito(value: string) {
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value !== value.trim() ||
      value.length > 256
    )
      throw errorCheckoutWg('AMBITO_REQUERIDO');
    return hash(['titular-checkout-wg', value]);
  }
  private async ahora(manager: EntityManager): Promise<number> {
    const [row] = await manager.query(
      'SELECT CAST(CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3)) * 1000 AS UNSIGNED) AS CHAR) AS ahora',
    );
    if (
      !/^\d{1,16}$/.test(String(row?.ahora)) ||
      !Number.isSafeInteger(Number(row.ahora))
    )
      throw errorCheckoutWg('RELOJ_BACK_NO_VERIFICABLE');
    return Number(row.ahora);
  }
}
