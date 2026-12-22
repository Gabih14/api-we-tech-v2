import { Injectable } from '@nestjs/common';
import type { CobroWg } from '../wg/wg-payment';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { pagoWgDeshabilitado } from './pago-wg.port';

/** No implementa HTTP. Consultar no autoriza reemitir un cobro ni crear pedidos. */
export abstract class CobroFinancieroWgPort {
  abstract readonly habilitado: boolean;
  /** Cota total de /yo + preconsulta + cobro/consulta, incluyendo timeouts. */
  abstract readonly maximoEnVueloMs: number;
  abstract enviar(externalId: string, cuerpo: CobroWg): Promise<RespuestaD2Wg>;
  abstract consultar(
    externalId: string,
    operacion: string,
  ): Promise<RespuestaD2Wg>;
}
@Injectable()
export class CobroFinancieroWgDeshabilitado extends CobroFinancieroWgPort {
  readonly habilitado = false;
  readonly maximoEnVueloMs = 0;
  enviar(): Promise<RespuestaD2Wg> {
    return Promise.reject(pagoWgDeshabilitado());
  }
  consultar(): Promise<RespuestaD2Wg> {
    return Promise.reject(pagoWgDeshabilitado());
  }
}
