import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import type { AltaPedidoWg } from '../wg/wg-contracts';

/**
 * Salida hacia WG para reservar. Devuelve la respuesta HTTP tal como llego; si no
 * hubo respuesta verificable, sin `status`. Nunca reintenta por su cuenta.
 */
export abstract class ReservaWgPort {
  /** Se consulta antes de crear o reclamar un intento. */
  abstract readonly habilitado: boolean;
  /**
   * Ultimo control antes de reclamar el intento. Si rechaza, el intento queda
   * COTIZADO y no se envia nada.
   */
  abstract autorizar(alta: AltaPedidoWg): Promise<void>;
  abstract reservar(alta: AltaPedidoWg): Promise<RespuestaD2Wg>;
  abstract consultar(externalId: string): Promise<RespuestaD2Wg>;
}

/** Unica implementacion disponible fuera de las pruebas: no llama a WG. */
@Injectable()
export class ReservaWgDeshabilitada extends ReservaWgPort {
  readonly habilitado = false;
  autorizar(): Promise<void> {
    return Promise.reject(reservaWgDeshabilitada());
  }
  reservar(): Promise<RespuestaD2Wg> {
    return Promise.reject(reservaWgDeshabilitada());
  }
  consultar(): Promise<RespuestaD2Wg> {
    return Promise.reject(reservaWgDeshabilitada());
  }
}

export const reservaWgDeshabilitada = () =>
  new ServiceUnavailableException({
    code: 'COMPRA_WG_DESHABILITADA',
    message: 'La reserva en WG no esta habilitada',
    retryable: false,
  });
