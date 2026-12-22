import { ForbiddenException } from '@nestjs/common';
import type { WgApiClient } from '../wg/wg-api.client';
import { objetoWg, WgApiError } from '../wg/wg-api-error';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { mapearPedidoD2Wg } from '../wg/wg-d2.mapper';
import type { CobroWg } from '../wg/wg-payment';
import { CobroFinancieroWgPort } from './cobro-financiero-wg.port';

/** No registrado en Nest. Se ejercita exclusivamente con cliente simulado.
 * La identidad exclusiva tienda-prueba se comprueba antes de cada recorrido.
 * El lease, la identidad financiera y los reintentos pertenecen a V5.
 */
export class CobroFinancieroWgPrueba extends CobroFinancieroWgPort {
  // WgApiClient admite hasta 60 s por llamada. Enviar hace /yo + GET + POST;
  // esta cota impide que el lease venza mientras cualquiera sigue en ejecucion.
  readonly maximoEnVueloMs = 3 * 60_000;
  constructor(
    private readonly client: Pick<
      WgApiClient,
      'identidad' | 'registrarCobro' | 'consultarPedido'
    >,
    readonly habilitado = false,
  ) {
    super();
  }

  async enviar(externalId: string, cuerpo: CobroWg): Promise<RespuestaD2Wg> {
    this.validar(externalId, cuerpo?.operacion);
    if (
      !cuerpo ||
      !['NAVE', 'TRANSFERENCIA'].includes(cuerpo.medio) ||
      typeof cuerpo.importe !== 'string' ||
      !/^\d{1,30}\.\d{2}$/.test(cuerpo.importe) ||
      BigInt(cuerpo.importe.replace('.', '')) <= 0n ||
      (cuerpo.medio === 'NAVE' &&
        !['debito', 'credito'].includes(cuerpo.tarjeta ?? '')) ||
      (cuerpo.tarjeta !== undefined &&
        !['debito', 'credito'].includes(cuerpo.tarjeta)) ||
      (cuerpo.fecha !== undefined &&
        (typeof cuerpo.fecha !== 'string' || !cuerpo.fecha.trim())) ||
      Object.keys(cuerpo).some(
        (key) =>
          !['medio', 'tarjeta', 'importe', 'operacion', 'fecha'].includes(key),
      )
    )
      throw new ForbiddenException('Cobro de prueba incompleto o inexacto');
    const copia = { ...cuerpo }; // El cuerpo persistido no se modifica ni regenera.
    await this.autorizar();
    const previa = await this.respuesta(() =>
      this.client.consultarPedido(externalId),
    );
    if (previa.status !== 200) return previa;
    const pedido = mapearPedidoD2Wg(previa.cuerpo, {
      externalId,
      erpCaminoLocal: 'WG',
    });
    if (pedido.tipo === 'INVALIDO') return {};
    if (pedido.tipo === 'REVISION' || pedido.dato.ambito === 'HISTORICO_NG')
      return previa; // V5 registra revision. Nunca mutar un historico.
    return this.respuesta(() => this.client.registrarCobro(externalId, copia));
  }

  async consultar(
    externalId: string,
    operacion: string,
  ): Promise<RespuestaD2Wg> {
    this.validar(externalId, operacion);
    await this.autorizar();
    // El GET documentado NO recibe operacion. No inventar un filtro ni interpretar
    // cobro.numero como eco de la operacion V5.
    return this.respuesta(() => this.client.consultarPedido(externalId));
  }

  private validar(externalId: string, operacion: string) {
    if (
      !this.habilitado ||
      typeof externalId !== 'string' ||
      !/^test-[a-f0-9]{32}$/.test(externalId) ||
      typeof operacion !== 'string' ||
      !/^[A-Za-z0-9._:-]{1,64}$/.test(operacion)
    )
      throw new ForbiddenException('Cobro WG PRUEBA no autorizado');
  }

  private async autorizar() {
    let identidad: unknown;
    try {
      identidad = await this.client.identidad();
    } catch {
      throw new ForbiddenException('Identidad WG PRUEBA no verificada');
    }
    const yo = objetoWg(identidad);
    if (
      yo?.nombre !== 'tienda-prueba' ||
      yo.origen !== 'tienda' ||
      !Array.isArray(yo.permisos) ||
      !yo.permisos.includes('pedidos')
    )
      throw new ForbiddenException('Identidad WG PRUEBA no verificada');
  }

  private async respuesta(
    call: () => Promise<unknown>,
  ): Promise<RespuestaD2Wg> {
    try {
      return { status: 200, cuerpo: await call() };
    } catch (error) {
      return error instanceof WgApiError
        ? {
            status: error.status,
            cuerpo: error.detalle,
            ...(error.retryAfterMs !== undefined
              ? { retryAfterMs: error.retryAfterMs }
              : {}),
          }
        : {}; // Resultado incierto, sin propagar mensajes ni credenciales.
    }
  }
}
