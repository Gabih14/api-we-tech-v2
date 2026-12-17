import type { ClientePedidoERP } from '../contracts/pedido-erp';

// D2.1: contratos internos, todavía sin consumidores ni despacho HTTP.
export type {
  PedidoD2Wg,
  DocumentoD2Wg,
  ComprobanteVigenteD2Wg,
  SolicitudLiberarD2Wg,
  SolicitudCancelarD2Wg,
  ResultadoD2Wg,
} from './wg-d2-contracts';

export interface RenglonWg {
  item: string;
  cantidad: number;
  precio: string;
  ajuste: number;
  series?: string[];
}

export interface AltaPedidoWg {
  origen: 'tienda';
  externalId: string;
  fecha: string;
  factura: 'X' | 'A' | 'B';
  cliente: {
    cuit?: string;
    dni?: string;
    razonSocial?: string;
    condicionIva?: ClientePedidoERP['condicionIva'];
    email?: string;
    telefono?: string;
    domicilio?: string;
    localidad?: string;
    provincia?: string;
  };
  items: RenglonWg[];
  descuento: { porcentaje: 0; cupon: string | null };
  envio: {
    modo: 'retira' | 'envio';
    direccion: string;
    transporte: string | null;
    costo: string;
  };
  pago: {
    medio: 'NAVE' | 'TRANSFERENCIA';
    estado: 'pendiente';
    importe: string;
    tarjeta?: 'debito' | 'credito';
  };
  reservar: true;
  notas: string;
  vendedor: 'WEB';
}
