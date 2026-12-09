/** Importes netos ya calculados y validados por la tienda, en centavos. */
export interface PedidoParaERP {
  externalId: string;
  fecha: Date;
  factura: 'A' | 'B' | null;
  ivaPorcentaje: number;
  totalCentavos: number;
  cliente: ClientePedidoERP;
  productos: ProductoPedidoERP[];
  envio:
    | { modo: 'pickup' }
    // Si el envío ya es un producto virtual, costoAdicionalCentavos debe ser cero.
    | {
        modo: 'shipping';
        direccion: string;
        transporte?: string;
        costoAdicionalCentavos: number;
      };
  pago: { medio: 'online' | 'transfer'; tarjeta?: 'debit' | 'credit' };
  cupon?: string;
  notas?: string;
}

export interface ClientePedidoERP {
  documento: { tipo: 'CUIT' | 'DNI'; numero: string };
  razonSocial?: string;
  apellido?: string;
  nombres?: string;
  condicionIva?: 'CF' | 'RM' | 'RI' | 'EX' | 'NC';
  email?: string;
  telefono?: string;
  domicilio?: string;
  localidad?: string;
  provincia?: string;
}

export interface ProductoPedidoERP {
  sku: string;
  cantidad: number;
  servicio?: boolean;
  subtotalCentavos: number;
  precioUnitarioAntesDeBonificacionCentavos?: number;
  series?: string[];
}

export const ESTADOS_PEDIDO_ERP = [
  'recibido',
  'reservado',
  'facturado',
  'entregado',
  'cancelado',
] as const;

export interface ResultadoPedidoERP {
  id?: number;
  caminoViejo?: boolean;
  externalId: string;
  estado: (typeof ESTADOS_PEDIDO_ERP)[number];
  presupuesto?: unknown;
  factura?: unknown;
  cobro?: unknown;
  saldo?: unknown;
  aviso?: string;
  reservaVence?: string;
  reservaMinutos?: number;
  pagoAVerificar?: boolean;
  reservaVencida?: boolean;
  notaCredito?: unknown;
  caePendiente?: boolean;
  reemplazaA?: unknown;
  plataARevisar?: unknown;
}

export interface OperacionesPedidoERP {
  crearPedido(pedido: PedidoParaERP): Promise<ResultadoPedidoERP>;
  consultarPedido(externalId: string): Promise<ResultadoPedidoERP>;
}
