import type {
  CotizacionWgV3,
  SolicitudCotizacionWgV3,
} from '../checkout-wg-v3/checkout-wg-v3.types';
import type { AltaPedidoWg } from '../wg/wg-contracts';
import type {
  ClientePedidoERP,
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
/** V2: confirma un presupuesto V3 ya emitido. No admite importes del navegador. */
export interface SolicitudIntentoPresupuestoWg {
  version: 2;
  cotizacionId: string;
  /** La misma solicitud cotizada; si difiere, la confirmacion se rechaza. */
  solicitud: SolicitudCotizacionWgV3;
  /** El documento sale de la solicitud cotizada. */
  cliente: Omit<ClientePedidoERP, 'documento'>;
}
/** Snapshot inmutable: presupuesto aceptado y cuerpo exacto del ALTA. */
export interface PresupuestoCongeladoWg {
  alcance: 'PRESUPUESTO_V3';
  moneda: 'PES';
  observadoEnMs: string;
  vigenteHastaMs: string;
  totalCentavos: string;
  presupuesto: CotizacionWgV3;
  alta: AltaPedidoWg;
}
/** Unica vista apta para una futura respuesta HTTP: sin datos personales ni tokens. */
export interface EstadoReservaCheckoutWg {
  version: 2;
  intentoId: string;
  externalId: string;
  estado: EstadoIntentoCheckoutWg;
  totalCentavos: string;
  reserva: { confirmada: boolean; venceEn: string | null };
  error: ErrorLocalCheckoutWg | null;
  compraHabilitada: false;
  puedeCobrar: false;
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
  /** Identidad estable para preparar/consultar sin crear otra intencion. */
  operacion?: string;
  referencia?: string;
  /** Evidencia de preparacion v4.0.1; no acredita fondos. */
  transaccionId?: string;
  checkoutUrl?: string;
  importeCentavos?: string;
  moneda?: 'ARS';
  /** Internal verification journal; never raw callbacks, tokens or payment bodies. */
  verificacionesNave?: Record<string, ObservacionNaveCheckoutWg>;
}
export interface ObservacionNaveCheckoutWg {
  solicitudId: string;
  pagoId: string;
  estado: 'INCIERTO' | 'PENDIENTE' | 'VERIFICADO' | 'REVISION';
  codigo: string;
  fondosVerificados: boolean;
  actualizadoMs: string;
  registroFinancieroId?: string;
}
export interface ErrorLocalCheckoutWg {
  codigo:
    | 'RESERVA_NO_CONFIRMADA'
    | 'RESERVA_RECHAZADA'
    | 'CONTRATO_EN_REVISION'
    | 'RESULTADO_INCIERTO'
    | 'VENCIMIENTO'
    | 'PAGO_VERIFICADO_PENDIENTE_WG'
    | 'PAGO_RECHAZADO';
  http?: number;
}
/** Resultado del futuro adaptador interno: NO es una respuesta inventada de Nave. */
export type ResultadoPreparacionPagoWg =
  | {
      tipo: 'PREPARADO';
      referencia: string;
      transaccionId: string;
      checkoutUrl: string;
      importeCentavos: string;
      moneda: 'ARS';
    }
  | { tipo: 'INCIERTO' }
  | { tipo: 'RECHAZADO_VERIFICADO' };
