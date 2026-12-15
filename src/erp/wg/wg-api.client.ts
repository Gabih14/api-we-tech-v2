import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { type AxiosInstance } from 'axios';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Agent } from 'node:https';
import { createSecureContext } from 'node:tls';
import type { AltaPedidoWg } from './wg-contracts';
import { clasificarErrorWg, WgApiError } from './wg-api-error';
import { validarExternalIdWg } from './wg-order.mapper';
import type { CobroWg } from './wg-payment';

const TOKEN_HEADER = 'X-Wetech-Service-Token';
const TLS_ERRORS = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

function retryAfterMs(header: unknown): number | undefined {
  if (typeof header !== 'string' || !header.trim()) return undefined;
  const ms = /^\d+$/.test(header.trim())
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  return Number.isSafeInteger(ms) ? Math.max(0, ms) : undefined;
}

function sanitizar(valor: unknown, token: string): unknown {
  if (typeof valor === 'string') return valor.replaceAll(token, '[redactado]');
  if (Array.isArray(valor)) return valor.map((item) => sanitizar(item, token));
  if (!valor || typeof valor !== 'object') return valor;
  return Object.fromEntries(
    Object.entries(valor).map(([campo, item]) => [
      campo.replaceAll(token, '[redactado]'),
      /token|authorization|password|secret/i.test(campo)
        ? '[redactado]'
        : sanitizar(item, token),
    ]),
  );
}

@Injectable()
export class WgApiClient {
  #conexion?: { http: AxiosInstance; token: string; timeoutMs: number };
  readonly #config: ConfigService;

  constructor(config: ConfigService) {
    this.#config = config;
  }

  crearPedido(cuerpo: AltaPedidoWg) {
    return this.solicitar('POST', 'pedidos', cuerpo);
  }

  registrarCobro(externalId: string, cuerpo: CobroWg) {
    validarExternalIdWg(externalId);
    return this.solicitar(
      'POST',
      `pedidos/tienda/${encodeURIComponent(externalId)}/cobro`,
      cuerpo,
    );
  }

  /** Identidad del token: {nombre, permisos, origen, empresa}. */
  identidad() {
    return this.solicitar('GET', 'yo');
  }

  consultarPedido(externalId: string) {
    validarExternalIdWg(externalId);
    return this.solicitar(
      'GET',
      `pedidos/tienda/${encodeURIComponent(externalId)}`,
    );
  }

  leerItem(id: string) {
    if (!id || id === '.' || id === '..')
      throw new Error('SKU inválido para WG');
    const ruta = id.includes('/')
      ? `items/por-id?${new URLSearchParams({ id })}`
      : `items/${encodeURIComponent(id)}`;
    return this.solicitar('GET', ruta);
  }

  leerItems(
    pagina: number,
    porPagina: number,
    lista: 'MINORISTA' | 'MAYORISTA',
  ) {
    if (
      !Number.isSafeInteger(pagina) ||
      pagina < 1 ||
      !Number.isSafeInteger(porPagina) ||
      porPagina < 1 ||
      porPagina > 200 ||
      !['MINORISTA', 'MAYORISTA'].includes(lista)
    )
      throw new Error('Consulta de catalogo WG invalida');
    // Sin desde: los cambios de stock no actualizan ese marcador.
    return this.solicitar(
      'GET',
      `items?${new URLSearchParams({
        lista,
        pagina: String(pagina),
        porPagina: String(porPagina),
      })}`,
    );
  }

  private conectar() {
    if (this.#conexion) return this.#conexion;
    try {
      const origen = new URL(this.#config.getOrThrow<string>('WG_API_URL'));
      const token = this.#config.getOrThrow<string>('WG_API_TOKEN').trim();
      const timeoutMs = Number(this.#config.get('WG_API_TIMEOUT_MS', 5000));
      const caPath = this.#config.get<string>('WG_CA_CERT')?.trim();
      const loopback = ['127.0.0.1', '[::1]'].includes(origen.hostname);
      const path = origen.pathname.replace(/\/+$/, '');
      if (
        !token ||
        !/^[\x21-\x7e]+$/.test(token) ||
        !Number.isInteger(timeoutMs) ||
        timeoutMs < 1 ||
        timeoutMs > 60000 ||
        origen.username ||
        origen.password ||
        origen.search ||
        origen.hash ||
        (path !== '' && path !== '/api/servicio') ||
        (origen.protocol !== 'https:' &&
          !(origen.protocol === 'http:' && loopback))
      ) {
        throw new Error();
      }
      const ca = caPath ? readFileSync(caPath) : undefined;
      if (ca) {
        new X509Certificate(ca);
        createSecureContext({ ca });
      }
      const http = axios.create({
        baseURL: `${origen.origin}/api/servicio/`,
        httpsAgent: new Agent({ ca, rejectUnauthorized: true }),
        proxy: false,
        maxRedirects: 0,
        maxContentLength: 4 * 1024 * 1024,
        timeout: timeoutMs,
        responseType: 'text',
        validateStatus: () => true,
        headers: { Accept: 'application/json' },
      });
      return (this.#conexion = { http, token, timeoutMs });
    } catch {
      throw new WgApiError(
        'configuracion',
        'URL, credencial, CA o timeout inválidos',
      );
    }
  }

  private async solicitar(
    method: 'GET' | 'POST',
    url: string,
    data?: AltaPedidoWg | CobroWg,
  ): Promise<unknown> {
    const { http, token, timeoutMs } = this.conectar();
    const escritura = method === 'POST';
    let respuesta;
    try {
      respuesta = await http.request<string>({
        method,
        url,
        data,
        headers: { [TOKEN_HEADER]: token },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (
        axios.isAxiosError(error) &&
        error.code &&
        TLS_ERRORS.has(error.code)
      ) {
        throw new WgApiError('configuracion', 'verificación TLS fallida');
      }
      // El servidor puede haber recibido el POST aunque el cliente no vea una respuesta.
      throw new WgApiError(
        escritura ? 'ambiguo' : 'recuperable',
        'sin respuesta utilizable',
      );
    }
    let cuerpo: unknown;
    try {
      cuerpo = JSON.parse(respuesta.data);
    } catch {
      // Un gateway puede devolver HTML, que no se incluye en los errores.
    }
    if (respuesta.status !== 200) {
      throw clasificarErrorWg(
        respuesta.status,
        sanitizar(cuerpo, token),
        escritura,
        retryAfterMs(respuesta.headers['retry-after']),
      );
    }
    if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) {
      throw new WgApiError(
        escritura ? 'ambiguo' : 'recuperable',
        'JSON de respuesta inválido',
        200,
      );
    }
    return sanitizar(cuerpo, token);
  }
}
