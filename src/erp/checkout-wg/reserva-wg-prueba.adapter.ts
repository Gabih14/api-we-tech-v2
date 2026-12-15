import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { WgApiClient } from '../wg/wg-api.client';
import { objetoWg, WgApiError } from '../wg/wg-api-error';
import type { AltaPedidoWg } from '../wg/wg-contracts';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { huellaComercialAltaWg } from './checkout-wg.presupuesto';
import { ReservaWgPort } from './reserva-wg.port';

type ClienteWg = Pick<
  WgApiClient,
  'identidad' | 'crearPedido' | 'consultarPedido'
>;

/** Solo existe en WG PRUEBA: la base real no reconoce este token. */
const IDENTIDAD_PRUEBA = { nombre: 'tienda-prueba', origen: 'tienda' };

const rechazo = (code: string, message: string) =>
  new ForbiddenException({ code, message, retryable: false });

/**
 * Adaptador HTTP exclusivo de WG PRUEBA. Sin huella autorizada queda
 * deshabilitado. Con ella envia como maximo un ALTA por instancia, y solo si:
 * - /yo identifica el token de PRUEBA con permiso de pedidos;
 * - el externalId tiene prefijo test- y todavia no existe en WG;
 * - el contenido comercial coincide con la huella autorizada.
 */
export class ReservaWgPruebaHttp extends ReservaWgPort {
  readonly habilitado: boolean;
  #autorizada: string | null = null;
  #enviado = false;

  constructor(
    private readonly client: ClienteWg,
    private readonly huellaAutorizada: string | null,
  ) {
    super();
    this.habilitado =
      typeof huellaAutorizada === 'string' &&
      /^[a-f0-9]{64}$/.test(huellaAutorizada);
  }

  async autorizar(alta: AltaPedidoWg): Promise<void> {
    if (!this.habilitado)
      throw rechazo('RESERVA_NO_AUTORIZADA', 'Falta la huella autorizada');
    if (this.#enviado)
      throw rechazo('RESERVA_YA_ENVIADA', 'Este proceso ya envio su ALTA');
    if (!/^test-[a-f0-9]{32}$/.test(alta.externalId))
      throw rechazo('EXTERNAL_ID_NO_DE_PRUEBA', 'externalId sin prefijo test-');
    if (huellaComercialAltaWg(alta) !== this.huellaAutorizada)
      throw rechazo(
        'RESERVA_NO_AUTORIZADA',
        'El pedido no coincide con el autorizado',
      );
    const yo = objetoWg(await this.client.identidad());
    if (
      yo?.nombre !== IDENTIDAD_PRUEBA.nombre ||
      yo.origen !== IDENTIDAD_PRUEBA.origen ||
      !Array.isArray(yo.permisos) ||
      !yo.permisos.includes('pedidos')
    )
      throw rechazo('ENTORNO_NO_ES_WG_PRUEBA', 'La identidad WG no es PRUEBA');
    // Un pedido existente con ese externalId se concilia; nunca se reenvia.
    const previa = await this.respuesta(() =>
      this.client.consultarPedido(alta.externalId),
    );
    const inexistente =
      previa.status === 404 &&
      !objetoWg(objetoWg(previa.cuerpo)?.detalle)?.caminoViejo &&
      !objetoWg(objetoWg(previa.cuerpo)?.detalle)?.pagoGuardado;
    if (!inexistente)
      throw new ConflictException({
        code: 'EXTERNAL_ID_YA_CONSULTABLE',
        message: 'No se confirmo que el externalId este libre en WG',
        retryable: false,
      });
    this.#autorizada = alta.externalId;
  }

  reservar(alta: AltaPedidoWg): Promise<RespuestaD2Wg> {
    if (
      this.#enviado ||
      this.#autorizada !== alta.externalId ||
      huellaComercialAltaWg(alta) !== this.huellaAutorizada
    )
      return Promise.reject(
        rechazo('RESERVA_NO_AUTORIZADA', 'ALTA no autorizado'),
      );
    this.#enviado = true; // Antes del POST: un fallo tampoco habilita otro.
    return this.respuesta(() => this.client.crearPedido(alta));
  }

  consultar(externalId: string): Promise<RespuestaD2Wg> {
    return this.respuesta(() => this.client.consultarPedido(externalId));
  }

  /** HTTP 200 -> cuerpo; otro HTTP -> status y cuerpo; sin respuesta -> {}. */
  private async respuesta(
    llamada: () => Promise<unknown>,
  ): Promise<RespuestaD2Wg> {
    try {
      return { status: 200, cuerpo: await llamada() };
    } catch (error) {
      if (error instanceof WgApiError && error.status !== undefined)
        return { status: error.status, cuerpo: error.detalle };
      return {};
    }
  }
}
