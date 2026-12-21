export type ClaseErrorWg =
  | 'configuracion'
  | 'definitivo'
  | 'recuperable'
  | 'ambiguo'
  | 'pago_guardado';

export class WgApiError extends Error {
  constructor(
    readonly clase: ClaseErrorWg,
    readonly motivo: string,
    readonly status?: number,
    readonly detalle?: unknown,
    readonly retryAfterMs?: number,
  ) {
    super(`WeTECH Gestión: ${motivo}${status ? ` (HTTP ${status})` : ''}`);
    this.name = 'WgApiError';
  }
}

export function objetoWg(valor: unknown): Record<string, unknown> | undefined {
  return valor && typeof valor === 'object' && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : undefined;
}

export function clasificarErrorWg(
  status: number,
  cuerpo: unknown,
  escritura: boolean,
  retryAfterMs?: number,
): WgApiError {
  const body = objetoWg(cuerpo);
  const detalle = objetoWg(body?.detalle);
  const error = (clase: ClaseErrorWg, motivo: string) =>
    new WgApiError(clase, motivo, status, body, retryAfterMs);
  switch (status) {
    case 401:
      return error('configuracion', 'credencial rechazada');
    case 403:
      return error('configuracion', 'acceso denegado');
    case 423:
      return error('recuperable', 'escritura bloqueada durante el corte');
    case 404:
      if (detalle?.caminoViejo === true)
        return error('definitivo', 'pedido histórico de solo consulta');
      if (detalle?.pagoGuardado === true)
        return error('pago_guardado', 'pago recibido por WG');
      if (detalle?.sinPedidos === true)
        return error('definitivo', 'base sin pedidos disponibles');
      return error('definitivo', 'recurso inexistente');
    case 409:
      if (body?.bloqueo === true)
        return error('recuperable', 'pedido bloqueado temporalmente');
      return detalle?.pagoGuardado === true
        ? error('pago_guardado', 'conflicto de contenido con pago guardado')
        : error('definitivo', 'conflicto de contenido');
    case 422:
      return detalle?.pagoGuardado === true
        ? error('pago_guardado', 'datos rechazados con pago guardado')
        : error(
            'definitivo',
            detalle?.noHay === true ? 'stock insuficiente' : 'datos rechazados',
          );
    case 429:
      return error('recuperable', 'límite de solicitudes');
    case 503:
      if (body?.ocupado === true) return error('recuperable', 'pedido ocupado');
      if (body?.sinBase === true)
        return error('recuperable', 'base temporalmente inaccesible');
      return error('configuracion', 'servicio WG sin configuración de pedidos');
    default:
      if (status >= 500 || (status >= 200 && status < 300)) {
        return error(
          escritura ? 'ambiguo' : 'recuperable',
          'respuesta inesperada',
        );
      }
      return error('definitivo', 'solicitud rechazada');
  }
}
