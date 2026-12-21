import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { moneyFromCents } from '../checkout-wg-v3/checkout-wg-v3.domain';
import {
  PagoWgPort,
  type PreparacionPagoWg,
} from './pago-wg.port';
import type { ResultadoPreparacionPagoWg } from './checkout-wg.types';

export interface ConfigPreparacionNaveV401 {
  contratoDocumentalAceptado: boolean;
  authUrl: string;
  authOriginAutorizado: string;
  intencionUrl: string;
  intencionOriginAutorizado: string;
  checkoutOriginAutorizado: string;
  callbackUrl: string;
  callbackOriginAutorizado: string;
  clientId: string;
  clientSecret: string;
  audience: string;
  platform: string;
  storeId: string;
}

export abstract class TransportePreparacionNave {
  abstract readonly habilitado: boolean;
  abstract solicitar(
    url: string,
    options: RequestInit,
  ): Promise<Pick<Response, 'ok' | 'headers' | 'json'>>;
}

export class TransportePreparacionNaveDeshabilitado extends TransportePreparacionNave {
  readonly habilitado = false;
  solicitar(): Promise<never> {
    return Promise.reject(
      new ServiceUnavailableException('Transporte Nave deshabilitado'),
    );
  }
}

/** Se construye solo desde una composicion de homologacion expresamente habilitada. */
export class TransportePreparacionNaveFetch extends TransportePreparacionNave {
  readonly habilitado = true;
  solicitar(url: string, options: RequestInit) {
    return fetch(url, options);
  }
}

const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
const texto = (value: unknown, max = 200): value is string =>
  typeof value === 'string' &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= max &&
  !/[\r\n\t]/.test(value);

/**
 * Contrato de alta documentado por Nave v4.0.1. No implementa consulta,
 * autenticidad de webhook ni idempotencia porque el PDF no las especifica.
 */
@Injectable()
export class PagoNaveSandboxV401 extends PagoWgPort {
  readonly habilitado: boolean;

  constructor(
    private readonly config: ConfigPreparacionNaveV401,
    private readonly transport: TransportePreparacionNave = new TransportePreparacionNaveDeshabilitado(),
  ) {
    super();
    this.habilitado =
      config.contratoDocumentalAceptado && transport.habilitado;
  }

  async preparar(
    solicitud: PreparacionPagoWg,
  ): Promise<ResultadoPreparacionPagoWg> {
    this.exigirHabilitado();
    if (solicitud.medio !== 'NAVE' || !solicitud.nave)
      throw new BadRequestException('Preparacion Nave invalida');
    this.validarSolicitud(solicitud);
    const authUrl = this.urlExacta(
      this.config.authUrl,
      this.config.authOriginAutorizado,
      'autenticacion',
    );
    const intencionUrl = this.urlExacta(
      this.config.intencionUrl,
      this.config.intencionOriginAutorizado,
      'intencion',
    );
    const callbackUrl = this.urlExacta(
      this.config.callbackUrl,
      this.config.callbackOriginAutorizado,
      'callback',
    );
    const token = await this.autenticar(authUrl);
    const nave = solicitud.nave;
    let raw: unknown;
    try {
      const response = await this.transport.solicitar(intencionUrl, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'axios',
        },
        body: JSON.stringify({
          platform: this.config.platform,
          store_id: this.config.storeId,
          callback_url: callbackUrl,
          order_id: solicitud.externalId,
          mobile: false,
          payment_request: {
            transactions: [
              {
                products: nave.productos.map((producto) => ({
                  id: producto.id,
                  name: producto.nombre,
                  description: producto.descripcion,
                  quantity: producto.cantidad,
                  unit_price: {
                    currency: 'ARS',
                    value: moneyFromCents(
                      BigInt(producto.precioUnitarioCentavos),
                    ),
                  },
                })),
                amount: {
                  currency: 'ARS',
                  value: moneyFromCents(BigInt(solicitud.totalCentavos)),
                },
              },
            ],
            buyer: {
              user_id: nave.comprador.usuarioId,
              doc_type: nave.comprador.tipoDocumento,
              doc_number: nave.comprador.numeroDocumento,
              user_email: nave.comprador.email,
              name: nave.comprador.nombre,
              phone: nave.comprador.telefono,
              billing_address: {
                street_1: nave.comprador.domicilio.calle1,
                street_2: nave.comprador.domicilio.calle2,
                city: nave.comprador.domicilio.ciudad,
                region: nave.comprador.domicilio.region,
                country: nave.comprador.domicilio.pais,
                zipcode: nave.comprador.domicilio.codigoPostal,
              },
            },
          },
        }),
      });
      if (
        !response.ok ||
        !response.headers.get('content-type')?.includes('application/json')
      )
        throw Error();
      raw = await response.json();
    } catch {
      // Sin consulta/idempotencia contractual, un timeout nunca habilita otro POST.
      throw new BadGatewayException('Nave no confirmo la preparacion');
    }
    return this.respuesta(raw, solicitud);
  }

  consultar(): Promise<ResultadoPreparacionPagoWg> {
    this.exigirHabilitado();
    // El PDF v4.0.1 no documenta una recuperacion autoritativa por order_id.
    return Promise.resolve({ tipo: 'INCIERTO' });
  }

  private async autenticar(url: string) {
    let raw: unknown;
    try {
      const response = await this.transport.solicitar(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          audience: this.config.audience,
          cache: true,
        }),
      });
      if (
        !response.ok ||
        !response.headers.get('content-type')?.includes('application/json')
      )
        throw Error();
      raw = await response.json();
    } catch {
      throw new BadGatewayException('Nave no confirmo autenticacion');
    }
    const token =
      raw && typeof raw === 'object'
        ? (raw as Record<string, unknown>).access_token
        : undefined;
    if (typeof token !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(token))
      throw new BadGatewayException('Nave no confirmo autenticacion');
    return token;
  }

  private respuesta(
    raw: unknown,
    solicitud: PreparacionPagoWg,
  ): ResultadoPreparacionPagoWg {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new BadGatewayException('Respuesta de preparacion Nave invalida');
    const root = raw as Record<string, unknown>;
    const data = root.data;
    if (root.success !== true || !data || typeof data !== 'object' || Array.isArray(data))
      throw new BadGatewayException('Respuesta de preparacion Nave invalida');
    const value = data as Record<string, unknown>;
    const amount = value.amount;
    if (!amount || typeof amount !== 'object' || Array.isArray(amount))
      throw new BadGatewayException('Respuesta de preparacion Nave invalida');
    const money = amount as Record<string, unknown>;
    if (
      !id(value.transaction_id) ||
      !id(value.payment_request_id) ||
      typeof value.checkout_url !== 'string' ||
      money.currency !== 'ARS' ||
      money.value !== moneyFromCents(BigInt(solicitud.totalCentavos))
    )
      throw new ConflictException('Identidad o importe Nave no coincide');
    const checkoutUrl = this.urlExacta(
      value.checkout_url,
      this.config.checkoutOriginAutorizado,
      'checkout',
      true,
    );
    return {
      tipo: 'PREPARADO',
      referencia: value.payment_request_id,
      transaccionId: value.transaction_id,
      checkoutUrl,
      importeCentavos: solicitud.totalCentavos,
      moneda: 'ARS',
    };
  }

  private validarSolicitud(solicitud: PreparacionPagoWg) {
    const nave = solicitud.nave!;
    if (
      !/^test-[a-f0-9]{32}$/.test(solicitud.externalId) ||
      !/^[a-f0-9-]{36}$/.test(solicitud.operacion) ||
      !/^[1-9]\d{0,31}$/.test(solicitud.totalCentavos) ||
      solicitud.moneda !== 'ARS' ||
      !/^\d{1,16}$/.test(solicitud.reservaVenceEnMs) ||
      !Array.isArray(nave.productos) ||
      nave.productos.length < 1 ||
      nave.productos.length > 200 ||
      ![this.config.clientId, this.config.clientSecret, this.config.audience]
        .every((value) => texto(value, 512)) ||
      !texto(this.config.platform, 128) ||
      !texto(this.config.storeId, 128)
    )
      throw new BadRequestException('Preparacion Nave invalida');
    let total = 0n;
    for (const product of nave.productos) {
      if (
        !texto(product.id, 128) ||
        !texto(product.nombre) ||
        !texto(product.descripcion, 500) ||
        !Number.isSafeInteger(product.cantidad) ||
        product.cantidad < 1 ||
        !/^[1-9]\d{0,31}$/.test(product.precioUnitarioCentavos)
      )
        throw new BadRequestException('Producto Nave invalido');
      total += BigInt(product.precioUnitarioCentavos) * BigInt(product.cantidad);
    }
    const buyer = nave.comprador;
    const address = buyer?.domicilio;
    if (
      total.toString() !== solicitud.totalCentavos ||
      !texto(buyer?.usuarioId) ||
      !['DNI', 'CUIT'].includes(buyer?.tipoDocumento) ||
      !texto(buyer?.numeroDocumento, 32) ||
      !texto(buyer?.email) ||
      !texto(buyer?.nombre) ||
      !texto(buyer?.telefono) ||
      !texto(address?.calle1) ||
      !texto(address?.calle2) ||
      !texto(address?.ciudad) ||
      !texto(address?.region) ||
      address?.pais !== 'AR' ||
      !texto(address?.codigoPostal, 32)
    )
      throw new BadRequestException('Comprador Nave invalido');
  }

  private urlExacta(
    value: unknown,
    origin: string,
    tipo: string,
    permiteQuery = false,
  ) {
    try {
      if (typeof value !== 'string') throw Error();
      const url = new URL(value);
      const allowed = new URL(origin);
      if (
        url.protocol !== 'https:' ||
        allowed.protocol !== 'https:' ||
        allowed.origin !== origin ||
        url.origin !== allowed.origin ||
        url.username ||
        url.password ||
        url.hash ||
        (!permiteQuery && url.search)
      )
        throw Error();
      return url.toString();
    } catch {
      throw new BadRequestException(`Destino Nave de ${tipo} no autorizado`);
    }
  }

  private exigirHabilitado() {
    if (!this.habilitado)
      throw new ServiceUnavailableException('Nave sandbox deshabilitado');
  }
}
