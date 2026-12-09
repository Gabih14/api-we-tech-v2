import { BadGatewayException } from '@nestjs/common';

// Estados ya reconocidos por el flujo NG. Otro esquema requiere revisión del
// contrato, no se interpreta como PENDING ni como pago confirmado.
const estados = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'REFUNDED',
] as const;
export function estadoVerificadoNave(raw: unknown): (typeof estados)[number] {
  const objeto = (valor: unknown): valor is Record<string, any> =>
    valor !== null && typeof valor === 'object' && !Array.isArray(valor);
  const pago = objeto(raw) && Object.hasOwn(raw, 'payment') ? raw.payment : raw;
  const estado =
    objeto(pago) && objeto(pago.status) ? pago.status.name : undefined;
  if (
    !objeto(raw) ||
    raw.error ||
    raw.errors ||
    (objeto(pago) && (pago.error || pago.errors)) ||
    !estados.includes(estado)
  ) {
    throw new BadGatewayException({
      code: 'ERR_NAVE_PAYMENT_CHECK_INVALID_SCHEMA',
      message: 'NAVE no devolvió un estado de pago verificable.',
      retryable: true,
    });
  }
  return estado;
}
