import type { ResultadoPedidoERP } from '../contracts/pedido-erp';

/** Texto decimal exacto: no implica moneda, escala fiscal ni acreditación. */
export type DecimalWg = string & { readonly decimalWg: unique symbol };
export type EstadoPedidoWg = ResultadoPedidoERP['estado'];
export type DatoWg<T> =
  | { estado: 'AUSENTE' | 'NULO' | 'INVALIDO' }
  | { estado: 'VALIDO'; valor: T };

/** Se conoce la presencia del campo, pero no su esquema ni su significado completo. */
export type DatoNoConfirmadoWg =
  | { estado: 'AUSENTE' | 'NULO' | 'INVALIDO' }
  | { estado: 'NO_CONFIRMADO'; forma: string; decimalObservado?: DecimalWg };

export interface DocumentoD2Wg {
  tipo: DatoWg<string>;
  comprobante: DatoWg<string>;
  numero: DatoWg<string>;
  total: DatoWg<DecimalWg>;
  cae: DatoWg<string>;
  vencimientoCae: DatoWg<string>;
}

export interface CobroD2Wg {
  /** El pedido queda atribuido por la identidad verificada de la consulta padre. */
  pedidoExternalId: string;
  numero: DatoWg<string>;
  operacion: DatoWg<string>;
  importe: DatoWg<DecimalWg>;
  medio: DatoWg<'NAVE' | 'TRANSFERENCIA'>;
}

export interface PedidoD2Wg {
  externalId: string;
  id: DatoWg<string>;
  caminoViejo: DatoWg<boolean>;
  ambito: 'WG' | 'HISTORICO_NG';
  mutaciones: 'NO_AUTORIZADAS_POR_ESTE_CONTRATO' | 'PROHIBIDAS_HISTORICO';
  estado: DatoWg<EstadoPedidoWg>;
  reserva: {
    vence: DatoWg<string>;
    minutos: DatoWg<number>;
    vencida: DatoWg<boolean>;
    pagoAVerificar: DatoWg<boolean>;
  };
  factura: DatoWg<DocumentoD2Wg>;
  saldo: DatoWg<DecimalWg>;
  moneda: 'NO_CONFIRMADA_POR_ESTE_CONTRATO';
  situacionSaldo:
    | 'DESCONOCIDA'
    | 'SIN_SALDO'
    | 'PENDIENTE'
    | 'PARCIAL'
    | 'SALDO_A_FAVOR'
    | 'INCONSISTENTE';
  cobro: DatoWg<{ numero: DatoWg<string> }>;
  cobros: DatoWg<CobroD2Wg[]>;
  notaCredito: DatoWg<DocumentoD2Wg>;
  reemplazaA: DatoWg<DocumentoD2Wg>;
  caePendiente: DatoWg<boolean>;
  devolucion: {
    aDevolver: DatoNoConfirmadoWg;
    dineroDevuelto: 'NO_ACREDITADO_POR_ESTE_CONTRATO';
  };
  plataARevisar: DatoWg<{ cantidad: number }>;
}

export interface ComprobanteVigenteD2Wg {
  externalIdConsultado: string;
  // Es contexto de la consulta, no una identidad ecoada por la respuesta.
  original: DatoWg<DocumentoD2Wg>;
  vigente: DatoWg<DocumentoD2Wg>;
  pases: DatoNoConfirmadoWg;
  numeroReusado: DatoWg<boolean>;
}

export type MapeoD2Wg<T> =
  | { tipo: 'INVALIDO'; incidencias: string[] }
  | { tipo: 'VALIDO' | 'REVISION'; dato: T; incidencias: string[] };

export interface ContextoPedidoD2Wg {
  externalId: string;
  erpCaminoLocal: 'NG' | 'WG';
}

export type SolicitudLiberarD2Wg = {
  operacion: 'LIBERAR';
  externalId: string;
  contratoCuerpo: 'PENDIENTE_CONFIRMACION';
};
export type SolicitudCancelarD2Wg = {
  operacion: 'CANCELAR';
  externalId: string;
  cuerpo: { motivo: string };
};

export type OperacionD2Wg = 'CONSULTAR' | 'LIBERAR' | 'CANCELAR';
export interface RespuestaD2Wg {
  /** Ausente cuando no se recibió respuesta HTTP. */
  status?: number;
  cuerpo?: unknown;
  /** Espera indicada por WG; nunca se deriva del body ni se pierde entre capas. */
  retryAfterMs?: number;
}
export type ResultadoD2Wg = {
  tipo:
    | 'EXITO'
    | 'RECHAZO'
    | 'AMBIGUO'
    | 'REVISION'
    | 'REINTENTABLE'
    | 'BLOQUEADO';
  motivo: string;
  siguiente:
    | 'NINGUNA'
    | 'CONSULTAR'
    | 'REVISION_HUMANA'
    | 'ESPERAR'
    | 'CORREGIR_CONFIGURACION';
  // Nunca es una autorización para reenviar un POST.
  reenvioAutomatico: false;
  senales: (
    | 'CAMINO_VIEJO'
    | 'PAGO_GUARDADO'
    | 'PAGADO_SIN_STOCK'
    | 'SIN_PEDIDOS'
  )[];
  status?: number;
  pedido?: PedidoD2Wg;
};
