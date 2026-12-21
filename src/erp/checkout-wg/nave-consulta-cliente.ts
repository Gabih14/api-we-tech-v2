import {
  BadGatewayException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { leerRespuestaNaveExistente } from './nave-ng-reader';

/** Transport is injected; no global fetch or automatic .env access. */
export abstract class TransporteConsultaNave {
  abstract readonly habilitado: boolean;
  abstract solicitar(
    url: string,
    options: RequestInit,
  ): Promise<Pick<Response, 'ok' | 'headers' | 'json'>>;
}
export class TransporteConsultaNaveDeshabilitado extends TransporteConsultaNave {
  readonly habilitado = false;
  solicitar(): Promise<never> {
    return Promise.reject(
      new ServiceUnavailableException('Transporte Nave deshabilitado'),
    );
  }
}
export interface ConfigConsultaNaveSandbox {
  /** Remains false until sandbox endpoints/scope have been confirmed externally. */
  sandboxConfirmado: boolean;
  authUrl: string;
  authOriginAutorizado: string;
  consultaOriginAutorizado: string;
  clientId: string;
  clientSecret: string;
  audience: string;
}

/** Existing NG auth+GET protocol, isolated from its checkout and webhook. */
export class ClienteConsultaNaveSandbox {
  constructor(
    private readonly config: ConfigConsultaNaveSandbox,
    private readonly transport: TransporteConsultaNave = new TransporteConsultaNaveDeshabilitado(),
  ) {}

  async consultar(urlPersistidaPorBackend: string) {
    if (
      !this.config.sandboxConfirmado ||
      !this.transport.habilitado ||
      ![
        this.config.clientId,
        this.config.clientSecret,
        this.config.audience,
      ].every((s) => typeof s === 'string' && s.length > 0)
    )
      throw new ServiceUnavailableException(
        'Consulta Nave sandbox no habilitada',
      );
    const auth = this.url(
      this.config.authUrl,
      this.config.authOriginAutorizado,
    );
    const check = this.url(
      urlPersistidaPorBackend,
      this.config.consultaOriginAutorizado,
    );
    let token: unknown;
    try {
      const response = await this.transport.solicitar(auth, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          audience: this.config.audience,
        }),
      });
      if (
        !response.ok ||
        !response.headers.get('content-type')?.includes('application/json')
      )
        throw Error();
      const raw: unknown = await response.json();
      token =
        raw && typeof raw === 'object'
          ? (raw as Record<string, unknown>).access_token
          : undefined;
      if (typeof token !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(token))
        throw Error();
    } catch {
      throw new BadGatewayException(
        'Nave no confirmo autenticacion de consulta',
      );
    }
    let raw: unknown;
    try {
      const response = await this.transport.solicitar(check, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': 'axios',
          Accept: 'application/json',
        },
      });
      if (
        !response.ok ||
        !response.headers.get('content-type')?.includes('application/json')
      )
        throw Error();
      raw = await response.json();
    } catch {
      throw new BadGatewayException('Nave no confirmo estado de pago');
    }
    return leerRespuestaNaveExistente(raw);
  }

  private url(value: string, origin: string) {
    try {
      const u = new URL(value),
        allowed = new URL(origin);
      if (
        u.protocol !== 'https:' ||
        allowed.protocol !== 'https:' ||
        u.origin !== allowed.origin ||
        allowed.origin !== origin ||
        u.username ||
        u.password ||
        u.hash ||
        (u.port && u.port !== '443')
      )
        throw Error();
      return u.toString();
    } catch {
      throw new BadRequestException(
        'Destino Nave fuera del perfil sandbox autorizado',
      );
    }
  }
}
