import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { ResultadoPreparacionPagoWg } from './checkout-wg.types';

export interface PreparacionPagoWg {
  externalId: string;
  operacion: string;
  medio: 'NAVE' | 'TRANSFERENCIA';
  moneda: 'ARS';
  totalCentavos: string;
  reservaVenceEnMs: string;
  /** Datos congelados por backend. React nunca aporta precios ni identidad. */
  nave?: {
    productos: {
      id: string;
      nombre: string;
      descripcion: string;
      cantidad: number;
      precioUnitarioCentavos: string;
    }[];
    comprador: {
      usuarioId: string;
      tipoDocumento: 'DNI' | 'CUIT';
      numeroDocumento: string;
      email: string;
      nombre: string;
      telefono: string;
      domicilio: {
        calle1: string;
        calle2: string;
        ciudad: string;
        region: string;
        pais: 'AR';
        codigoPostal: string;
      };
    };
  };
}

/** Puerto interno: no define ni inventa todavia el contrato HTTP de Nave. */
export abstract class PagoWgPort {
  abstract readonly habilitado: boolean;
  abstract preparar(
    solicitud: PreparacionPagoWg,
  ): Promise<ResultadoPreparacionPagoWg>;
  abstract consultar(
    solicitud: PreparacionPagoWg,
  ): Promise<ResultadoPreparacionPagoWg>;
}

export const pagoWgDeshabilitado = () =>
  new HttpException(
    {
      code: 'PAGO_WG_NO_HABILITADO',
      message: 'La preparacion de pagos WG no esta habilitada',
      retryable: false,
    },
    HttpStatus.LOCKED,
  );

/** Unica implementacion no simulada: responde 423 y nunca llama proveedores. */
@Injectable()
export class PagoWgDeshabilitado extends PagoWgPort {
  readonly habilitado = false;
  preparar(): Promise<ResultadoPreparacionPagoWg> {
    return Promise.reject(pagoWgDeshabilitado());
  }
  consultar(): Promise<ResultadoPreparacionPagoWg> {
    return Promise.reject(pagoWgDeshabilitado());
  }
}
