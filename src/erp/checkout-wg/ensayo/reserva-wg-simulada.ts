import type { RespuestaD2Wg } from '../../wg/wg-d2-contracts';
import type { AltaPedidoWg } from '../../wg/wg-contracts';
import { ReservaWgPort } from '../reserva-wg.port';

type Guion = (externalId: string) => RespuestaD2Wg | Promise<RespuestaD2Wg>;

/** WG ficticio, sin red: para pruebas y ensayos. Nunca se registra en un modulo. */
export class ReservaWgSimulada extends ReservaWgPort {
  habilitado = true;
  readonly altas: AltaPedidoWg[] = [];
  readonly consultas: string[] = [];
  alAlta: Guion;
  alConsultar: Guion;

  constructor(venceEn: string) {
    super();
    this.alAlta = this.alConsultar = (id) => reservado(id, venceEn);
  }
  autorizar() {
    return Promise.resolve();
  }
  async reservar(alta: AltaPedidoWg) {
    this.altas.push(structuredClone(alta));
    return this.alAlta(alta.externalId);
  }
  async consultar(externalId: string) {
    this.consultas.push(externalId);
    return this.alConsultar(externalId);
  }
}

export const reservado = (
  externalId: string,
  reservaVence: string | null,
  extra: Record<string, unknown> = {},
): RespuestaD2Wg => ({
  status: 200,
  cuerpo: {
    pedido: { id: 1, origen: 'tienda', externalId },
    estado: 'reservado',
    reservaVence,
    reservaMinutos: 15,
    ...extra,
  },
});
