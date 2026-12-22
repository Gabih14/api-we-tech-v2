import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

/**
 * Codigos estables de error del recorrido V4 (/checkout-wg/v1/intentos).
 * El frontend decide SOLO por `code` (y `details`), nunca por `message`.
 * HttpErrorFilter reenvia `code`, `message`, `retryable` y `details`: todo dato
 * de recuperacion debe viajar en `details`.
 */
const CATALOGO = {
  // 409: conflictos de estado o identidad.
  COTIZACION_YA_UTILIZADA: [
    409,
    'El presupuesto ya tiene un intento de compra',
    false,
  ],
  CLAVE_INTENTO_REUTILIZADA: [
    409,
    'La clave del intento ya tiene otro contenido',
    false,
  ],
  TRANSICION_NO_PERMITIDA: [
    409,
    'Transicion de checkout WG no permitida',
    false,
  ],
  INTENTO_NO_RESERVABLE: [
    409,
    'El intento no tiene un presupuesto reservable',
    false,
  ],
  EXTERNAL_ID_PREPARADO_INVALIDO: [409, 'externalId preparado invalido', false],
  EXTERNAL_ID_PREPARADO_NO_COINCIDE: [
    409,
    'El externalId preparado no coincide',
    false,
  ],
  PEDIDO_LOCAL_SIN_VINCULO: [409, 'Pedido WG sin vinculo verificable', false],
  PEDIDO_LOCAL_NO_VERIFICABLE: [
    409,
    'Identidad local WG no verificable',
    false,
  ],
  RELOJ_BACK_NO_VERIFICABLE: [409, 'Reloj de back no verificable', true],
  // Laboratorio: limite de una reserva real por autorizacion.
  RESERVA_LAB_LIMITE_ALCANZADO: [
    409,
    'Limite de reservas de laboratorio alcanzado',
    false,
  ],
  RESERVA_LAB_NO_VERIFICABLE: [
    503,
    'No se pudo verificar el limite de reservas de laboratorio',
    false,
  ],
  // 400/403/404/503.
  CLAVE_INTENTO_INVALIDA: [400, 'Clave de intento invalida', false],
  AMBITO_REQUERIDO: [400, 'Ambito autenticado requerido', false],
  RESULTADO_PAGO_INVALIDO: [400, 'Resultado interno de pago invalido', false],
  INTENTO_NO_DISPONIBLE: [404, 'Intento no disponible', false],
  WG_RESERVA_NO_AUTORIZADA: [403, 'Reserva WG no autorizada', false],
  WG_CONSULTA_NO_AUTORIZADA: [403, 'Consulta WG no autorizada', false],
  WG_IDENTIDAD_NO_VERIFICADA: [403, 'Identidad WG PRUEBA no verificada', false],
  RECORRIDO_WG_CERRADO: [503, 'Recorrido HTTP WG cerrado', false],
} as const satisfies Record<string, readonly [number, string, boolean]>;

const CLASES: Record<number, new (cuerpo: object) => HttpException> = {
  400: BadRequestException,
  403: ForbiddenException,
  404: NotFoundException,
  409: ConflictException,
  503: ServiceUnavailableException,
};

export type CodigoErrorCheckoutWg = keyof typeof CATALOGO;
export const CODIGOS_ERROR_CHECKOUT_WG = Object.keys(
  CATALOGO,
) as CodigoErrorCheckoutWg[];

export interface DetallesErrorCheckoutWg {
  /** Intento del mismo titular que el cliente puede consultar o conciliar. */
  intentoId?: string;
}

export function errorCheckoutWg(
  code: CodigoErrorCheckoutWg,
  details?: DetallesErrorCheckoutWg,
): HttpException {
  const [status, message, retryable] = CATALOGO[code];
  const cuerpo = { code, message, retryable, ...(details ? { details } : {}) };
  // Conserva la subclase de Nest: los llamadores internos distinguen por clase.
  return new CLASES[status](cuerpo);
}
