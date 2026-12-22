import type { WgApiClient } from '../wg/wg-api.client';
import { objetoWg, WgApiError } from '../wg/wg-api-error';
import type { AltaPedidoWg } from '../wg/wg-contracts';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { ReservaWgPort } from './reserva-wg.port';
import { errorCheckoutWg } from './checkout-wg.errores';
import { esIdentidadWgPrueba } from './identidad-wg-prueba';

/** Registro con doble flag de ensayo; ambos desactivados por defecto.
 * La exclusividad del ALTA pertenece al lease persistente V4, no a la memoria.
 */
export class ReservaWgHttp extends ReservaWgPort {
  constructor(
    private readonly client: Pick<
      WgApiClient,
      'identidad' | 'crearPedido' | 'consultarPedido'
    >,
    readonly habilitado = false,
  ) {
    super();
  }

  async autorizar(alta: AltaPedidoWg) {
    if (
      !this.habilitado ||
      !/^test-[a-f0-9]{32}$/.test(alta.externalId) ||
      alta.origen !== 'tienda' ||
      alta.reservar !== true
    )
      throw errorCheckoutWg('WG_RESERVA_NO_AUTORIZADA');
    await this.exigirIdentidadPrueba();
  }

  /** /yo debe ser exactamente la identidad autorizada (tienda-prueba-2). */
  private async exigirIdentidadPrueba() {
    if (!esIdentidadWgPrueba(await this.client.identidad()))
      throw errorCheckoutWg('WG_IDENTIDAD_NO_VERIFICADA');
  }

  async reservar(alta: AltaPedidoWg): Promise<RespuestaD2Wg> {
    await this.autorizar(alta);
    const previa = await this.consultar(alta.externalId);
    const detalle = objetoWg(objetoWg(previa.cuerpo)?.detalle);
    // Solo un 404 inequivoco permite el primer ALTA. Un resultado existente o
    // incierto vuelve al mapeador V4, nunca se convierte en otro pedido.
    if (
      previa.status !== 404 ||
      detalle?.caminoViejo ||
      detalle?.pagoGuardado ||
      detalle?.pagadoSinStock ||
      detalle?.pagoNoCubre
    )
      return previa;
    return this.respuesta(() => this.client.crearPedido(alta));
  }

  async consultar(externalId: string) {
    if (!this.habilitado || !/^test-[a-f0-9]{32}$/.test(externalId))
      throw errorCheckoutWg('WG_CONSULTA_NO_AUTORIZADA');
    // Verifica identidad tambien en recuperaciones despues de reiniciar.
    await this.exigirIdentidadPrueba();
    return this.respuesta(() => this.client.consultarPedido(externalId));
  }

  private async respuesta(
    call: () => Promise<unknown>,
  ): Promise<RespuestaD2Wg> {
    try {
      return { status: 200, cuerpo: await call() };
    } catch (error) {
      return error instanceof WgApiError
        ? { status: error.status, cuerpo: error.detalle }
        : {};
    }
  }
}
