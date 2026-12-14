import type {
  PedidoParaERP,
  ResultadoPedidoERP,
} from '../contracts/pedido-erp';

/** Contratos INTERNOS de preparación, no DTO HTTP ni campos/estados nuevos de WG. */
export interface SolicitudIntentoCheckoutWg {
  productos: { sku: string; cantidad: number }[];
  medio: PedidoParaERP['pago']['medio'];
}
export interface SnapshotPreciosCheckoutWg {
  /** Lector backend de confianza: respuesta WG sin importes convertidos a number. */
  items: unknown[];
  moneda: string;
  observadoEnMs: number;
  vigenteHastaMs: number;
}
export interface CotizacionCheckoutWg {
  lista: 'MINORISTA';
  moneda: string;
  observadoEnMs: string;
  vigenteHastaMs: string;
  lineas: {
    sku: string;
    cantidad: number;
    precio: string;
    subtotalCentavos: string;
  }[];
  totalCentavos: string;
  /** Sin inferir impuestos, descuentos o costos que el contrato no confirma. */
  alcance: 'PRODUCTOS_SIN_AJUSTES';
}
export const ESTADOS_INTENTO_CHECKOUT_WG = [
  'COTIZADO',
  'RESERVANDO',
  'RESERVA_INCIERTA',
  'RESERVADO',
  'RESERVA_RECHAZADA',
  'VENCIDO',
  'INICIANDO_PAGO',
  'PAGO_INCIERTO',
  'PAGO_PREPARADO',
  'REVISION',
] as const;
export type EstadoIntentoCheckoutWg =
  (typeof ESTADOS_INTENTO_CHECKOUT_WG)[number];
export interface OperacionLocalCheckoutWg {
  token: string;
  modo: 'ALTA' | 'PREPARAR' | 'CONSULTA';
  leaseHastaMs: string;
  resultadoHash: string | null;
}
export interface ReservaLocalCheckoutWg extends OperacionLocalCheckoutWg {
  estadoRemoto?: ResultadoPedidoERP['estado'];
  venceEnMs?: string;
}
export interface PagoLocalCheckoutWg extends OperacionLocalCheckoutWg {
  referencia?: string;
}
export interface ErrorLocalCheckoutWg {
  codigo:
    | 'RESERVA_NO_CONFIRMADA'
    | 'RESERVA_RECHAZADA'
    | 'CONTRATO_EN_REVISION'
    | 'RESULTADO_INCIERTO'
    | 'VENCIMIENTO'
    | 'PAGO_RECHAZADO';
  http?: number;
}
/** Resultado del futuro adaptador interno: NO es una respuesta inventada de Nave. */
export type ResultadoPreparacionPagoWg =
  | { tipo: 'PREPARADO'; referencia: string }
  | { tipo: 'INCIERTO' }
  | { tipo: 'RECHAZADO_VERIFICADO' };
