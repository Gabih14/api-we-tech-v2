import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { Pedido } from '../../pedido/entities/pedido.entity';
import {
  mapearComprobanteVigenteD2Wg,
  mapearPedidoD2Wg,
} from '../wg/wg-d2.mapper';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { validarExternalIdWg } from '../wg/wg-order.mapper';
import {
  ERRORES_PROYECCION_WG,
  FUENTES_PROYECCION_WG,
  PedidoWgProyeccion,
  type ErrorProyeccionWg,
  type FuenteProyeccionWg,
  type ObservacionProyeccionWg,
} from './pedido-wg-proyeccion.entity';

export interface IntentoProyeccionWg {
  pedidoId: number;
  fuente: FuenteProyeccionWg;
  secuencia: string;
  token: string;
}

/** Persistencia local, sin HTTP ni actualización de pedido. No está registrada en AppModule. */
@Injectable()
export class PedidoWgProyeccionService {
  constructor(@InjectDataSource('back') private readonly back: DataSource) {}

  async iniciar(
    pedidoId: number,
    fuente: FuenteProyeccionWg,
  ): Promise<IntentoProyeccionWg> {
    this.validarClave(pedidoId, fuente);
    return this.back.transaction(async (manager) => {
      const pedido = await this.pedidoWg(manager, pedidoId);
      const anterior = await manager.findOneBy(PedidoWgProyeccion, {
        pedido_id: pedidoId,
        fuente,
      });
      const secuencia = (BigInt(anterior?.secuencia ?? '0') + 1n).toString();
      const token = randomUUID();
      const fila = manager.create(PedidoWgProyeccion, {
        ...anterior,
        pedido_id: pedidoId,
        fuente,
        external_id: pedido.external_id,
        secuencia,
        token,
        iniciada_en_ms: await this.ahora(manager),
        finalizada_en_ms: null,
        resultado_hash: null,
        observacion: null,
        estado: 'EN_CURSO',
      });
      await manager.save(PedidoWgProyeccion, fila);
      return { pedidoId, fuente, secuencia, token };
    });
  }

  registrarRespuesta(intento: IntentoProyeccionWg, respuesta: RespuestaD2Wg) {
    return this.finalizar(intento, (pedido) => {
      const http = this.http(respuesta.status);
      if (http !== 200)
        return {
          observacion: null,
          error: {
            codigo: http === undefined ? 'SIN_RESPUESTA' : 'HTTP',
            ...(http ? { http } : {}),
          } as ErrorProyeccionWg,
        };
      const observacion =
        intento.fuente === 'PEDIDO'
          ? mapearPedidoD2Wg(respuesta.cuerpo, {
              externalId: pedido.external_id,
              erpCaminoLocal: 'WG',
            })
          : mapearComprobanteVigenteD2Wg(respuesta.cuerpo, pedido.external_id);
      let error: ErrorProyeccionWg | null = null;
      if (observacion.tipo === 'INVALIDO')
        error = { codigo: 'CONTRATO_INVALIDO', http };
      else if (
        'ambito' in observacion.dato &&
        observacion.dato.ambito === 'HISTORICO_NG'
      )
        error = { codigo: 'HISTORICO_REMOTO', http };
      else if (observacion.tipo === 'REVISION')
        error = { codigo: 'CONTRATO_EN_REVISION', http };
      return { observacion, error };
    });
  }

  registrarError(intento: IntentoProyeccionWg, error: ErrorProyeccionWg) {
    if (!ERRORES_PROYECCION_WG.includes(error.codigo))
      throw new Error('Codigo de error de proyeccion no admitido');
    const http = this.http(error.http);
    if (error.http !== undefined && http === undefined)
      throw new Error('Estado HTTP de proyeccion invalido');
    return this.finalizar(intento, () => ({
      observacion: null,
      error: { codigo: error.codigo, ...(http ? { http } : {}) },
    }));
  }

  async consultar(pedidoId: number, fuente: FuenteProyeccionWg) {
    this.validarClave(pedidoId, fuente);
    return this.back.transaction(async (manager) => {
      await this.pedidoWg(manager, pedidoId);
      const fila = await manager.findOneBy(PedidoWgProyeccion, {
        pedido_id: pedidoId,
        fuente,
      });
      if (!fila) return null;
      const ahora = BigInt(await this.ahora(manager));
      const edad =
        fila.valida_en_ms === null ? null : ahora - BigInt(fila.valida_en_ms);
      return {
        fila,
        antiguedadUltimaValidaMs:
          edad === null ? null : (edad < 0n ? 0n : edad).toString(),
      };
    });
  }

  private async finalizar(
    intento: IntentoProyeccionWg,
    preparar: (pedido: Pedido) => {
      observacion: ObservacionProyeccionWg | null;
      error: ErrorProyeccionWg | null;
    },
  ) {
    this.validarClave(intento.pedidoId, intento.fuente);
    if (
      !/^[1-9]\d*$/.test(intento.secuencia) ||
      !/^[a-f0-9-]{36}$/.test(intento.token)
    )
      throw new Error('Intento de proyeccion invalido');
    return this.back.transaction(async (manager) => {
      const pedido = await this.pedidoWg(manager, intento.pedidoId);
      const fila = await manager.findOneBy(PedidoWgProyeccion, {
        pedido_id: intento.pedidoId,
        fuente: intento.fuente,
      });
      if (!fila) throw new Error('Intento de proyeccion inexistente');
      if (fila.external_id !== pedido.external_id)
        throw new Error('Identidad de proyeccion inconsistente');
      if (
        String(fila.secuencia) !== intento.secuencia ||
        fila.token !== intento.token
      )
        return { aplicada: false, motivo: 'ATRASADA' as const };
      const resultado = preparar(pedido);
      const huella = createHash('sha256')
        .update(JSON.stringify(resultado))
        .digest('hex');
      if (fila.resultado_hash !== null) {
        if (fila.resultado_hash !== huella)
          throw new Error(
            'Intento de proyeccion ya finalizado con otro resultado',
          );
        return { aplicada: false, motivo: 'REPETIDA' as const };
      }
      const ahora = await this.ahora(manager);
      const valida =
        resultado.observacion?.tipo === 'VALIDO' && resultado.error === null;
      await manager.update(
        PedidoWgProyeccion,
        { pedido_id: intento.pedidoId, fuente: intento.fuente },
        {
          observacion: resultado.observacion,
          error: resultado.error,
          error_en_ms: resultado.error ? ahora : null,
          estado: valida
            ? 'VALIDO'
            : resultado.observacion?.tipo === 'REVISION' ||
                resultado.error?.codigo === 'HISTORICO_REMOTO'
              ? 'REVISION'
              : 'ERROR',
          finalizada_en_ms: ahora,
          resultado_hash: huella,
          ...(valida
            ? { ultima_valida: resultado.observacion, valida_en_ms: ahora }
            : {}),
        },
      );
      return {
        aplicada: true,
        motivo: valida ? ('VALIDA' as const) : ('NO_VALIDA' as const),
      };
    });
  }

  private validarClave(pedidoId: number, fuente: FuenteProyeccionWg) {
    if (
      !Number.isSafeInteger(pedidoId) ||
      pedidoId <= 0 ||
      !FUENTES_PROYECCION_WG.includes(fuente)
    )
      throw new Error('Clave de proyeccion invalida');
  }

  private async pedidoWg(manager: EntityManager, id: number) {
    // Mismo orden de locks en todos los caminos: padre y después proyección.
    const pedido = await manager.findOne(Pedido, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!pedido || pedido.erp_camino !== 'WG')
      throw new Error('Proyeccion exclusiva de pedidos WG existentes');
    validarExternalIdWg(pedido.external_id);
    if (
      (await manager.count(Pedido, {
        where: { external_id: pedido.external_id, erp_camino: 'WG' },
      })) !== 1
    )
      throw new Error('externalId WG ambiguo en back');
    return pedido;
  }

  private async ahora(manager: EntityManager): Promise<string> {
    const [row] = await manager.query(
      'SELECT CAST(CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3)) * 1000 AS UNSIGNED) AS CHAR) AS ahora',
    );
    return row.ahora;
  }

  private http(valor: unknown): number | undefined {
    return typeof valor === 'number' &&
      Number.isInteger(valor) &&
      valor >= 100 &&
      valor <= 599
      ? valor
      : undefined;
  }
}
