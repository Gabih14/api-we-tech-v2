import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type {
  PedidoParaERP,
  ResultadoPedidoERP,
} from '../contracts/pedido-erp';
import { Pedido } from '../../pedido/entities/pedido.entity';
import { mapearAltaPedidoWg, validarExternalIdWg } from '../wg/wg-order.mapper';
import { importeACentavos, type CobroWg } from '../wg/wg-payment';
import { objetoWg } from '../wg/wg-api-error';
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

  registrarTransferencia(
    pedidoId: number,
    pago: Pick<
      EventoPagoWg,
      'referencia' | 'operacion' | 'importeCentavos' | 'fueraDeTermino'
    >,
  ) {
    return this.registrarPago(pedidoId, {
      ...pago,
      medio: 'TRANSFERENCIA',
      identidadVerificada: true,
    });
  }

  async registrarPago(
    pedidoId: number,
    evento: EventoPagoWg,
  ): Promise<ErpOutbox> {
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
        ...(tarjeta ? { tarjeta } : {}),
        ...(evento.fueraDeTermino ? { fueraDeTermino: true } : {}),
        identidadVerificada: evento.identidadVerificada,
      },
    };
    const buscar = async (manager: EntityManager) => {
      const where = clavePago
        ? [{ clave }, { clave_pago: clavePago }]
        : [{ clave }];
      const anterior = await manager.findOne(ErpOutbox, { where });
      if (anterior) {
        this.validarHuella(anterior, payload);
        if (anterior.pedido_id !== pedidoId)
          throw new ConflictException('Pago asociado a otro pedido');
      }
      return anterior;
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
        const anterior = await buscar(manager);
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
        const anterior = await buscar(this.back.manager);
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
    return this.back.getRepository(Pedido).existsBy({
      id: op.pedido_id,
      external_id: op.external_id,
      erp_camino: 'WG',
      estado: 'PENDIENTE',
    });
  }

  async finalizar(op: ErpOutbox, resultado: ResultadoOutbox): Promise<void> {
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
        !resultado.confirmarPedido
      )
        return;
      const factura = objetoWg(resultado.respuesta?.factura)!;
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
