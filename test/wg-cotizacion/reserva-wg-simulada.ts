import type { RespuestaD2Wg } from '../../src/erp/wg/wg-d2-contracts';
import type { AltaPedidoWg } from '../../src/erp/wg/wg-contracts';
import { ReservaWgPort } from '../../src/erp/checkout-wg/reserva-wg.port';

type Guion = (externalId: string) => RespuestaD2Wg | Promise<RespuestaD2Wg>;

/** WG ficticio y sin red. Cada prueba fija la respuesta de ALTA y de consulta. */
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
