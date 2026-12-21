import { estadoVerificadoNave } from '../../pedido/nave-payment-verification';
import { mapNavePaymentToCobroInput } from '../../pedido/nave-payment.mapper';

const objeto = (v: unknown): Record<string, unknown> | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
const identificador = (v: unknown): string | null =>
  typeof v === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(v)
    ? v
    : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
      ? String(v)
      : null;

/** Decimal text from the known NG response shape; NEVER accepts float money. */
export function centavosExactosNave(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(0|[1-9]\d{0,29})(?:\.(\d{1,2}))?$/.exec(value);
  return match
    ? (
        BigInt(match[1]) * 100n +
        BigInt((match[2] ?? '').padEnd(2, '0'))
      ).toString()
    : null;
}

/** Reads fields already handled by NG, without calling its financial workflow. */
export function leerRespuestaNaveExistente(raw: unknown) {
  const estado = estadoVerificadoNave(raw);
  const outer = objeto(raw)!;
  const pago = objeto(Object.hasOwn(outer, 'payment') ? outer.payment : raw)!;
  const transaction =
    Array.isArray(pago.transactions) && pago.transactions.length === 1
      ? objeto(pago.transactions[0])
      : undefined;
  const amount = objeto(pago.amount) ?? objeto(transaction?.amount);
  const method = objeto(pago.payment_method);
  let tarjeta: 'credito' | 'debito' | undefined;
  if (estado === 'APPROVED' && method?.type === 'card_payment') {
    try {
      const mapped = mapNavePaymentToCobroInput(raw);
      tarjeta = mapped.medioId === 'CREDITO NAVE' ? 'credito' : 'debito';
    } catch {
      /* Preserve unsupported payment as evidence requiring review. */
    }
  }
  return {
    estadoProveedor: estado,
    externalId: identificador(pago.external_payment_id),
    pagoId: identificador(pago.id),
    codigoPago: identificador(pago.payment_code),
    operacionAutorizacion: identificador(
      objeto(transaction?.auth_data)?.operation_id,
    ),
    importeCentavos: centavosExactosNave(amount?.value),
    moneda:
      typeof amount?.currency === 'string' &&
      /^[A-Z]{3,16}$/.test(amount.currency)
        ? amount.currency
        : null,
    ...(tarjeta ? { tarjeta } : {}),
    // Current NG response handling does not establish either of these bindings.
    comercioVerificado: false as const,
    preparacionVerificada: false as const,
  };
}
