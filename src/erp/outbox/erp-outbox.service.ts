import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager, In } from 'typeorm';
import type {
  PedidoParaERP,
  ResultadoPedidoERP,
} from '../contracts/pedido-erp';
import { Pedido } from '../../pedido/entities/pedido.entity';
import { mapearAltaPedidoWg, validarExternalIdWg } from '../wg/wg-order.mapper';
import { importeACentavos, type CobroWg } from '../wg/wg-payment';
import { objetoWg } from '../wg/wg-api-error';
import {
  escriturasErpBloqueadas,
  mantenimientoCompras,
} from '../erp-write-policy';
import { identidadEconomica, normalizarEventoPago } from './pago-identidad';
import {
  ErpOutbox,
  type AccionOutbox,
  type EstadoOutbox,
  type EventoPagoWg,
  type PayloadOutbox,
} from './erp-outbox.entity';

const hash = (...partes: unknown[]) =>
  createHash('sha256').update(JSON.stringify(partes)).digest('hex');
const LEASE_SEGUNDOS = 180;
const listaParaReclamar = `((estado = 'PENDIENTE' AND proximo_intento <= NOW())
  OR (estado = 'PROCESANDO' AND vence_lease <= NOW()))`;

export interface ResultadoOutbox {
  estado: EstadoOutbox;
  accion: AccionOutbox;
  esperaMs?: number;
  status?: number;
  motivo?: string;
  detalle?: unknown;
  respuesta?: ResultadoPedidoERP;
  confirmarPedido?: boolean;
}

@Injectable()
export class ErpOutboxService {
  constructor(@InjectDataSource('back') private readonly back: DataSource) {}

  /** Sólo evidencia verificada por el proveedor/origen. Nunca confirma ni despacha. */
  async registrarPagoEnRevision(externalId: string, evento: EventoPagoWg) {
    validarExternalIdWg(externalId);
    evento = normalizarEventoPago(evento);
    const estable = Boolean(evento.operacion || evento.referencia);
    const clave = evento.operacion
      ? hash('WG', 'COBRO', evento.operacion)
      : estable
        ? hash('REVISION', evento.medio, evento.referencia, externalId)
        : hash('OBSERVACION_SIN_IDENTIDAD', randomUUID());
    const clavePago = evento.referencia
      ? hash(evento.medio, evento.referencia)
      : null;
    const guardar = async (manager: EntityManager) => {
      const anterior = estable
        ? await this.buscarPago(manager, externalId, clave, clavePago, evento)
        : null;
      if (anterior) return anterior;
      return this.insertarRevision(
        manager,
        externalId,
        clave,
        { tipo: 'COBRO', cuerpo: null, evento },
        clavePago,
        estable
          ? 'pago_requiere_revision_en_corte'
          : 'observacion_sin_identidad_de_pago',
      );
    };
    return this.back.transaction(guardar).catch(async (error) => {
      if (!esDuplicado(error)) throw error;
      return this.back.transaction(guardar);
    });
  }

  private async buscarPago(
    manager: EntityManager,
    externalId: string,
    clave: string,
    clavePago: string | null,
    evento: EventoPagoWg,
  ): Promise<ErpOutbox | null> {
    const where = clavePago
      ? [{ clave }, { clave_pago: clavePago }]
      : [{ clave }];
    const anterior = await manager.findOne(ErpOutbox, { where });
    if (!anterior) return null;
    if (
      anterior.external_id === externalId &&
      anterior.payload.tipo === 'COBRO' &&
      hash(identidadEconomica(anterior.payload.evento)) ===
        hash(identidadEconomica(evento))
    )
      return anterior;
    const conflicto = hash(
      'REVISION_CONFLICTO',
      anterior.clave,
      externalId,
      identidadEconomica(evento),
    );
    const existente = await manager.findOneBy(ErpOutbox, { clave: conflicto });
    if (existente) return existente;
    // No rearmar una revision ni reemplazar el evento original. Si ya hay HTTP
    // en vuelo no se puede deshacer: conservar ambas evidencias para el local.
    await manager.update(
      ErpOutbox,
      { id: anterior.id, estado: In(['PENDIENTE', 'BLOQUEADA']) },
      { estado: 'REVISION', ultimo_motivo: 'pago_con_evidencia_conflictiva' },
    );
    return this.insertarRevision(
      manager,
      externalId,
      conflicto,
      { tipo: 'COBRO', cuerpo: null, evento },
      null,
      'pago_con_evidencia_conflictiva',
      anterior.id,
    );
  }

  private async insertarRevision(
    manager: EntityManager,
    externalId: string,
    clave: string,
    payload: PayloadOutbox,
    clavePago: string | null,
    motivo: string,
    dependeDe?: number,
  ) {
    const pedido = await manager.findOneBy(Pedido, { external_id: externalId });
    return manager.save(
      ErpOutbox,
      manager.create(ErpOutbox, {
        pedido_id: pedido?.id ?? null,
        external_id: externalId,
        erp_camino: pedido?.erp_camino ?? null,
        tipo: 'COBRO',
        clave,
        clave_pago: clavePago,
        hash_payload: hash(payload),
        payload,
        depende_de: dependeDe ?? null,
        estado: 'REVISION',
        accion: 'ENVIAR',
        proximo_intento: new Date(0),
        creado: new Date(),
        ultimo_motivo: motivo,
      }),
    );
  }

  /** Entrada interna para pedidos previamente validados por la tienda. */
  async crearPedido(datos: PedidoParaERP): Promise<Pedido> {
    const cuerpo = mapearAltaPedidoWg(datos);
    const clave = hash('WG', 'ALTA', datos.externalId);
    const payload: PayloadOutbox = { tipo: 'ALTA', cuerpo };
    return this.back
      .transaction(async (manager) => {
        const anterior = await manager.findOneBy(ErpOutbox, { clave });
        if (anterior) return this.pedidoDeAlta(manager, anterior, payload);
        if (
          await manager.findOneBy(Pedido, { external_id: datos.externalId })
        ) {
          throw new ConflictException('externalId de pedido ya utilizado');
        }
        const pedido = await manager.save(
          Pedido,
          manager.create(Pedido, {
            erp_camino: 'WG',
            external_id: datos.externalId,
            estado: 'PENDIENTE',
            cliente_cuit: cuerpo.cliente.cuit ?? cuerpo.cliente.dni!,
            cliente_nombre: cuerpo.cliente.razonSocial ?? '',
            cliente_mail: cuerpo.cliente.email ?? '',
            telefono: cuerpo.cliente.telefono,
            total: datos.totalCentavos / 100,
            metodo_pago: datos.pago.medio,
            factura_tipo: datos.factura,
            factura_iva_porcentaje: datos.ivaPorcentaje,
            delivery_method: datos.envio.modo,
            cliente_ubicacion: cuerpo.envio.direccion,
            cliente_direccion: cuerpo.envio.direccion || null,
            costo_envio: Number(cuerpo.envio.costo),
            codigo_cupon: datos.cupon,
            productos: datos.productos.map((producto) => ({
              nombre: producto.sku,
              cantidad: producto.cantidad,
              precio_unitario:
                producto.subtotalCentavos / (100 * producto.cantidad),
              subtotal: producto.subtotalCentavos / 100,
              ajuste_porcentaje: null,
              deposito_reserva: null,
            })),
          }),
        );
        const persistido = await manager.findOneByOrFail(Pedido, {
          id: pedido.id,
        });
        if (importeACentavos(persistido.total) !== datos.totalCentavos) {
          throw new ConflictException(
            'El pedido local no conserva el importe validado',
          );
        }
        await this.insertar(manager, pedido, clave, payload);
        return pedido;
      })
      .catch(async (error) => {
        if (!esDuplicado(error)) throw error;
        const anterior = await this.back.manager.findOneByOrFail(ErpOutbox, {
          clave,
        });
        return this.pedidoDeAlta(this.back.manager, anterior, payload);
      });
  }

  async registrarTransferencia(
    pedidoId: number,
    pago: Pick<
      EventoPagoWg,
      'referencia' | 'operacion' | 'importeCentavos' | 'fueraDeTermino'
    >,
  ) {
    const pedido = await this.back.manager.findOneBy(Pedido, { id: pedidoId });
    if (!pedido)
      throw new ConflictException(
        'Pedido requerido para conciliar transferencia',
      );
    const evento: EventoPagoWg = {
      ...pago,
      medio: 'TRANSFERENCIA',
      moneda: 'ARS',
      identidadVerificada: true,
    };
    if (
      mantenimientoCompras() ||
      (pedido.erp_camino === 'NG' && escriturasErpBloqueadas())
    ) {
      return this.registrarPagoEnRevision(pedido.external_id, evento);
    }
    return this.registrarPago(pedidoId, evento);
  }

  async registrarPago(
    pedidoId: number,
    evento: EventoPagoWg,
  ): Promise<ErpOutbox> {
    evento = normalizarEventoPago(evento);
    const { medio, referencia, operacion, importeCentavos, tarjeta } = evento;
    const clavePago = referencia ? hash(medio, referencia) : null;
    const clave = operacion
      ? hash('WG', 'COBRO', operacion)
      : hash('WG', 'COBRO', medio, referencia, pedidoId);
    const importeValido =
      Number.isSafeInteger(importeCentavos) && importeCentavos! > 0;
    const cuerpo: CobroWg | null =
      referencia &&
      operacion &&
      operacion.length <= 64 &&
      importeValido &&
      (evento.moneda === undefined || evento.moneda === 'ARS') &&
      (medio !== 'NAVE' || tarjeta)
        ? {
            medio,
            ...(tarjeta ? { tarjeta } : {}),
            importe: (importeCentavos! / 100).toFixed(2),
            operacion,
          }
        : null;
    const payload: PayloadOutbox = {
      tipo: 'COBRO',
      cuerpo,
      evento: {
        medio,
        referencia,
        operacion,
        importeCentavos,
        ...(evento.moneda !== undefined ? { moneda: evento.moneda } : {}),
        ...(evento.importeOriginal !== undefined
          ? { importeOriginal: evento.importeOriginal }
          : {}),
        ...(tarjeta ? { tarjeta } : {}),
        ...(evento.fueraDeTermino ? { fueraDeTermino: true } : {}),
        identidadVerificada: evento.identidadVerificada,
      },
    };
    return this.back
      .transaction(async (manager) => {
        const pedido = await manager.findOne(Pedido, {
          where: { id: pedidoId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!pedido || pedido.erp_camino !== 'WG')
          throw new ConflictException('Pedido WG requerido');
        validarExternalIdWg(pedido.external_id);
        if (!operacion && !referencia) {
          return this.insertarRevision(
            manager,
            pedido.external_id,
            hash('OBSERVACION_SIN_IDENTIDAD', randomUUID()),
            { tipo: 'COBRO', cuerpo: null, evento },
            null,
            'observacion_sin_identidad_de_pago',
          );
        }
        const anterior = await this.buscarPago(
          manager,
          pedido.external_id,
          clave,
          clavePago,
          evento,
        );
        if (anterior) return anterior;
        const alta = await manager.findOneBy(ErpOutbox, {
          pedido_id: pedidoId,
          tipo: 'ALTA',
          erp_camino: 'WG',
        });
        const tarde =
          evento.fueraDeTermino ||
          ['CANCELADO', 'CANCELADO_MANUAL'].includes(pedido.estado);
        const medioCorrecto =
          pedido.metodo_pago === (medio === 'NAVE' ? 'online' : 'transfer');
        const motivo = tarde
          ? 'pago_fuera_de_termino'
          : !alta
            ? 'alta_wg_sin_trazabilidad'
            : !evento.identidadVerificada ||
                !cuerpo ||
                !medioCorrecto ||
                pedido.estado !== 'PENDIENTE' ||
                importeACentavos(pedido.total) !== importeCentavos
              ? 'pago_requiere_validacion'
              : undefined;
        return this.insertar(
          manager,
          pedido,
          clave,
          payload,
          clavePago,
          alta?.id,
          motivo,
        );
      })
      .catch(async (error) => {
        if (!esDuplicado(error)) throw error;
        const pedido = await this.back.manager.findOneByOrFail(Pedido, {
          id: pedidoId,
        });
        const anterior = await this.back.transaction((manager) =>
          this.buscarPago(
            manager,
            pedido.external_id,
            clave,
            clavePago,
            evento,
          ),
        );
        if (!anterior) throw error;
        return anterior;
      });
  }

  private async insertar(
    manager: EntityManager,
    pedido: Pedido,
    clave: string,
    payload: PayloadOutbox,
    clavePago: string | null = null,
    dependencia?: number,
    motivo?: string,
  ) {
    return manager.save(
      ErpOutbox,
      manager.create(ErpOutbox, {
        pedido_id: pedido.id,
        external_id: pedido.external_id,
        erp_camino: 'WG',
        tipo: payload.tipo,
        clave,
        clave_pago: clavePago,
        hash_payload: hash(payload),
        payload,
        depende_de: dependencia ?? null,
        estado: motivo ? 'REVISION' : 'PENDIENTE',
        accion: 'ENVIAR',
        proximo_intento: new Date(0),
        creado: new Date(),
        ultimo_motivo: motivo ?? null,
      }),
    );
  }

  private validarHuella(anterior: ErpOutbox, payload: PayloadOutbox) {
    if (anterior.hash_payload !== hash(payload)) {
      throw new ConflictException('La clave ERP ya tiene otro contenido');
    }
  }

  private pedidoDeAlta(
    manager: EntityManager,
    anterior: ErpOutbox,
    payload: PayloadOutbox,
  ) {
    this.validarHuella(anterior, payload);
    if (anterior.pedido_id === null)
      throw new ConflictException('Alta sin pedido local');
    return manager.findOneByOrFail(Pedido, {
      id: anterior.pedido_id,
      erp_camino: 'WG',
    });
  }

  async reclamar(): Promise<ErpOutbox | null> {
    const repo = this.back.getRepository(ErpOutbox);
    const candidatas = await repo
      .createQueryBuilder('o')
      .where("erp_camino = 'WG' AND " + listaParaReclamar)
      // V5 tiene su propio puerto financiero aislado y deshabilitado. El worker
      // historico no puede reclamar esos avisos, ni siquiera al vencer su lease.
      .andWhere("o.accion IN ('ENVIAR', 'CONCILIAR', 'VERIFICAR_PAGO')")
      .andWhere(
        `NOT EXISTS (
        SELECT 1 FROM erp_outbox anterior WHERE anterior.pedido_id = o.pedido_id
        AND anterior.id < o.id AND anterior.estado <> 'COMPLETADA'
      )`,
      )
      .andWhere(
        `(o.depende_de IS NULL OR EXISTS (
        SELECT 1 FROM erp_outbox alta WHERE alta.id = o.depende_de AND alta.estado = 'COMPLETADA'
      ))`,
      )
      .orderBy('o.id', 'ASC')
      .take(20)
      .getMany();
    for (const candidata of candidatas) {
      const token = randomUUID();
      const accion =
        candidata.estado === 'PROCESANDO' && candidata.accion === 'ENVIAR'
          ? 'CONCILIAR'
          : candidata.accion;
      const resultado = await repo
        .createQueryBuilder()
        .update()
        .set({
          estado: 'PROCESANDO',
          accion,
          token_reclamo: token,
          vence_lease: () =>
            `DATE_ADD(NOW(), INTERVAL ${LEASE_SEGUNDOS} SECOND)`,
          intentos: () => 'intentos + 1',
        })
        .where('id = :id AND intentos = :intentos AND ' + listaParaReclamar, {
          id: candidata.id,
          intentos: candidata.intentos,
        })
        .execute();
      if (resultado.affected)
        return {
          ...candidata,
          accion,
          estado: 'PROCESANDO',
          token_reclamo: token,
          intentos: candidata.intentos + 1,
        };
    }
    return null;
  }

  async renovar(op: ErpOutbox): Promise<boolean> {
    const resultado = await this.back
      .getRepository(ErpOutbox)
      .createQueryBuilder()
      .update()
      .set({
        vence_lease: () => `DATE_ADD(NOW(), INTERVAL ${LEASE_SEGUNDOS} SECOND)`,
      })
      .where(
        "id = :id AND token_reclamo = :token AND estado = 'PROCESANDO' AND vence_lease > NOW()",
        { id: op.id, token: op.token_reclamo },
      )
      .execute();
    return Boolean(resultado.affected);
  }

  async pedidoSiguePendiente(op: ErpOutbox): Promise<boolean> {
    if (op.pedido_id === null) return false;
    return this.back.getRepository(Pedido).existsBy({
      id: op.pedido_id,
      external_id: op.external_id,
      erp_camino: 'WG',
      estado: 'PENDIENTE',
    });
  }

  async finalizar(op: ErpOutbox, resultado: ResultadoOutbox): Promise<void> {
    if (resultado.respuesta?.caminoViejo) {
      resultado = {
        ...resultado,
        estado: 'REVISION',
        confirmarPedido: false,
        motivo: 'historico_solo_consulta',
      };
    }
    await this.back.transaction(async (manager) => {
      const actualizacion = await manager
        .getRepository(ErpOutbox)
        .createQueryBuilder()
        .update()
        .set({
          estado: resultado.estado,
          accion: resultado.accion,
          token_reclamo: null,
          vence_lease: null,
          ultimo_http: resultado.status,
          ultimo_motivo: resultado.motivo ?? null,
          ...(resultado.detalle !== undefined
            ? { detalle: () => ':detalle' }
            : {}),
          ...(resultado.respuesta ? { respuesta: () => ':respuesta' } : {}),
          proximo_intento: () => 'DATE_ADD(NOW(), INTERVAL :segundos SECOND)',
        })
        .where(
          "id = :id AND token_reclamo = :token AND estado = 'PROCESANDO' AND vence_lease > NOW()",
          {
            id: op.id,
            token: op.token_reclamo,
            segundos: Math.ceil((resultado.esperaMs ?? 0) / 1000),
            detalle:
              resultado.detalle == null
                ? null
                : JSON.stringify(resultado.detalle),
            respuesta: resultado.respuesta
              ? JSON.stringify(resultado.respuesta)
              : null,
          },
        )
        .execute();
      if (
        !actualizacion.affected ||
        op.tipo !== 'COBRO' ||
        op.pedido_id === null ||
        !resultado.confirmarPedido
      )
        return;
      const factura = objetoWg(resultado.respuesta?.factura)!;
      const conflicto = await manager.findOneBy(ErpOutbox, {
        depende_de: op.id,
        estado: 'REVISION',
        ultimo_motivo: 'pago_con_evidencia_conflictiva',
      });
      if (conflicto) return;
      const tipo = factura.tipo;
      const numero = factura.comprobante;
      await manager.update(
        Pedido,
        { id: op.pedido_id, erp_camino: 'WG', estado: 'PENDIENTE' },
        {
          estado: 'APROBADO',
          aprobado: new Date(),
          ...(typeof tipo === 'string' && tipo.length <= 4
            ? { comprobante_tipo: tipo }
            : {}),
          ...(typeof numero === 'string' && numero.length <= 16
            ? { comprobante_numero: numero }
            : {}),
        },
      );
    });
  }
}

function esDuplicado(error: unknown): boolean {
  return (error as { code?: string })?.code === 'ER_DUP_ENTRY';
}
