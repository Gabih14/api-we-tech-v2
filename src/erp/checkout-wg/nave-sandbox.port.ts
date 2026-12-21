import { Injectable, ServiceUnavailableException } from '@nestjs/common';

/** Contracts INTERNAL to WeTECH. These are NOT asserted Nave HTTP field names. */
export interface AvisoNaveSandbox {
  intentoId: string;
  solicitudId: string;
  pagoId: string;
}
export interface PagoNaveCanonico {
  pagoId: string;
  solicitudId: string;
  externalId: string;
  comercioId: string;
  posId: string;
  estado: 'APROBADO' | 'PENDIENTE' | 'RECHAZADO' | 'DESCONOCIDO';
  importeCentavos: string;
  moneda: string;
  tarjeta?: 'credito' | 'debito';
}

/** Only a trusted implementation may authenticate and map provider responses. */
export abstract class NaveSandboxPort {
  abstract readonly contratoConfirmado: boolean;
  abstract readonly comercioId: string;
  abstract readonly posId: string;
  abstract autenticarNotificacion(
    body: unknown,
    headers: Readonly<Record<string, string>>,
  ): Promise<AvisoNaveSandbox>;
  abstract consultarPago(solicitudId: string, pagoId: string): Promise<unknown>;
}

@Injectable()
export class NaveSandboxDeshabilitado extends NaveSandboxPort {
  readonly contratoConfirmado = false;
  readonly comercioId = '';
  readonly posId = '';
  autenticarNotificacion(): Promise<AvisoNaveSandbox> {
    return Promise.reject(
      new ServiceUnavailableException('Contrato Nave sandbox no confirmado'),
    );
  }
  consultarPago(): Promise<unknown> {
    return Promise.reject(
      new ServiceUnavailableException('Contrato Nave sandbox no confirmado'),
    );
  }
}
