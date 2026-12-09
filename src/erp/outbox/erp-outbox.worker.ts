import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mantenimientoCompras } from '../erp-write-policy';
import { Interval } from '@nestjs/schedule';
import type { ResultadoPedidoERP } from '../contracts/pedido-erp';
import { objetoWg, WgApiError } from '../wg/wg-api-error';
import { WgErpAdapter } from '../wg/wg-erp.adapter';
import { importeACentavos } from '../wg/wg-payment';
import type { AccionOutbox, ErpOutbox } from './erp-outbox.entity';
import { ErpOutboxService, type ResultadoOutbox } from './erp-outbox.service';

const MAX_INTENTOS = 12;

@Injectable()
export class ErpOutboxWorker {
  private readonly logger = new Logger(ErpOutboxWorker.name);
  private ejecutando = false;

  constructor(
    private readonly outbox: ErpOutboxService,
    private readonly wg: WgErpAdapter,
    private readonly config: ConfigService,
  ) {}

  private habilitado() {
    const flag = (nombre: string, valor: string) =>
      String(this.config.get(nombre, valor)).trim().toLowerCase();
    return (
      !mantenimientoCompras() &&
      flag('WG_DESPACHO_ACTIVO', 'false') === 'true' &&
      flag('WG_PAUSA', 'false') === 'false'
    );
  }

  @Interval(5000)
  async ejecutar(): Promise<void> {
    if (this.ejecutando || !this.habilitado()) return;
    this.ejecutando = true;
    try {
      for (let i = 0; i < 20 && this.habilitado(); i++) {
        const op = await this.outbox.reclamar();
        if (!op) break;
        const resultado = await this.procesar(op);
        if (resultado) await this.outbox.finalizar(op, resultado);
        // Una condición de infraestructura puede afectar a todas las operaciones.
        if (resultado?.estado === 'BLOQUEADA' || resultado?.status === 429)
          break;
      }
    } catch {
      // El lease permite recuperar un POST aunque falle la transacción local.
      this.logger.error(
        'Error del worker WG; revisar back y leases pendientes',
      );
    } finally {
      this.ejecutando = false;
    }
  }

  private async procesar(op: ErpOutbox): Promise<ResultadoOutbox | undefined> {
    let accion = op.accion;
    const pendiente = (esperaMs = 0): ResultadoOutbox => ({
      estado: 'PENDIENTE',
      accion,
      esperaMs,
    });
    const revisar = (
      motivo: string,
      respuesta?: ResultadoPedidoERP,
    ): ResultadoOutbox => ({ estado: 'REVISION', accion, motivo, respuesta });
    const completada = (
      respuesta: ResultadoPedidoERP,
      confirmarPedido?: boolean,
    ): ResultadoOutbox => ({
      estado: 'COMPLETADA',
      accion,
      respuesta,
      status: 200,
      confirmarPedido,
    });
    const consultar = async () => {
      try {
        return await this.wg.consultarPedido(op.external_id);
      } catch (error) {
        if (
          error instanceof WgApiError &&
          error.status === 404 &&
          error.motivo === 'recurso inexistente'
        )
          return null;
        throw error;
      }
    };

    try {
      if (!this.habilitado()) return pendiente();
      if (op.intentos > MAX_INTENTOS) return revisar('intentos_agotados');
      if (accion !== 'ENVIAR') {
        const remoto = await consultar();
        if (remoto?.caminoViejo)
          return revisar('historico_solo_consulta', remoto);
        if (op.payload.tipo === 'COBRO') {
          if (
            remoto &&
            saldoConfirmado(remoto, op.payload.evento.importeCentavos)
          ) {
            // La consulta confirma el saldo del pedido, pero no atribuye el cobro
            // a nuestra operación. Dejar el evento a disposición del local.
            return {
              ...revisar('pedido_pagado_operacion_sin_correspondencia', remoto),
              confirmarPedido: false,
            };
          }
          if (remoto?.estado === 'cancelado' || hayRevision(remoto)) {
            return revisar(
              'cobro_requiere_revision_en_wg',
              remoto ?? undefined,
            );
          }
          if (accion === 'VERIFICAR_PAGO') {
            return {
              ...pendiente(espera(op.intentos)),
              motivo: 'pago_guardado_pendiente_de_aplicacion',
              respuesta: remoto ?? undefined,
            };
          }
          if (
            remoto &&
            (remoto.cobro || remoto.factura || remoto.pagoAVerificar)
          ) {
            return revisar('cobro_sin_correspondencia_suficiente', remoto);
          }
        }
        // Una reserva visible no demuestra que el cuerpo coincida. WG valida
        // esa equivalencia al recibir el mismo POST y puede devolver 409.
      }
      if (!this.habilitado()) return pendiente();
      if (!(await this.outbox.pedidoSiguePendiente(op))) {
        return revisar('pedido_local_ya_no_admite_despacho');
      }
      if (!(await this.outbox.renovar(op))) return undefined;
      if (!this.habilitado()) return pendiente();
      if (op.payload.tipo === 'ALTA') {
        const alta = await this.wg.enviarAlta(op.payload.cuerpo);
        if (alta.caminoViejo) return revisar('historico_solo_consulta', alta);
        return alta.estado === 'reservado' ||
          alta.estado === 'facturado' ||
          alta.estado === 'entregado'
          ? completada(alta)
          : revisar('alta_sin_reserva_confirmada', alta);
      }
      if (!op.payload.cuerpo) return revisar('pago_sin_datos_para_despacho');
      const cobro = await this.wg.registrarCobro(
        op.external_id,
        op.payload.cuerpo,
      );
      if (cobro.caminoViejo) return revisar('historico_solo_consulta', cobro);
      if (saldoConfirmado(cobro, op.payload.evento.importeCentavos))
        return completada(cobro, true);
      if (cobro.estado === 'cancelado' || hayRevision(cobro))
        return revisar('cobro_requiere_revision_en_wg', cobro);
      accion = 'VERIFICAR_PAGO';
      return {
        ...pendiente(espera(op.intentos)),
        respuesta: cobro,
        motivo: 'cobro_aceptado_sin_confirmacion_total',
      };
    } catch (error) {
      if (!(error instanceof WgApiError))
        return revisar('error_interno_de_operacion');
      const informacion = {
        status: error.status,
        motivo: error.motivo,
        detalle: error.detalle,
      };
      if (
        error.clase === 'configuracion' ||
        error.motivo === 'base sin pedidos disponibles'
      ) {
        return { ...informacion, estado: 'BLOQUEADA', accion };
      }
      if (
        error.clase === 'pago_guardado' &&
        op.tipo === 'COBRO' &&
        error.status === 404
      ) {
        accion = 'VERIFICAR_PAGO';
      } else if (error.clase === 'ambiguo' && accion !== 'VERIFICAR_PAGO') {
        accion = 'CONCILIAR';
      } else if (
        error.clase === 'definitivo' ||
        error.clase === 'pago_guardado'
      ) {
        return { ...informacion, estado: 'REVISION', accion };
      }
      const minimo =
        error.status === 429 && error.retryAfterMs === undefined ? 900000 : 0;
      return {
        ...pendiente(
          Math.max(espera(op.intentos), minimo, error.retryAfterMs ?? 0),
        ),
        ...informacion,
      };
    }
  }
}

function espera(intentos: number) {
  return Math.min(15_000 * 2 ** Math.min(intentos - 1, 10), 30 * 60_000);
}

function hayRevision(respuesta: ResultadoPedidoERP | null) {
  return (
    Array.isArray(respuesta?.plataARevisar) &&
    respuesta.plataARevisar.length > 0
  );
}

function saldoConfirmado(
  respuesta: ResultadoPedidoERP,
  importe: number | null,
) {
  const factura = objetoWg(respuesta.factura);
  const cobro = objetoWg(respuesta.cobro);
  return (
    !respuesta.caminoViejo &&
    importe !== null &&
    !hayRevision(respuesta) &&
    (respuesta.estado === 'facturado' || respuesta.estado === 'entregado') &&
    importeACentavos(respuesta.saldo) === 0 &&
    importeACentavos(factura?.total) === importe &&
    typeof factura?.comprobante === 'string' &&
    factura.comprobante.trim() !== '' &&
    typeof cobro?.numero === 'string' &&
    cobro.numero.trim() !== ''
  );
}
