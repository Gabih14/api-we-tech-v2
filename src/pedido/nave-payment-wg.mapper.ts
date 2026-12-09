import type { EventoPagoWg } from '../erp/outbox/erp-outbox.entity';
import { importeACentavos } from '../erp/wg/wg-payment';

function identificador(valor: unknown): string | null {
  if (typeof valor === 'string') return valor.trim() || null;
  return typeof valor === 'number' && Number.isSafeInteger(valor)
    ? String(valor)
    : null;
}

/** Usa exclusivamente datos de la respuesta verificada, nunca del webhook. */
export function mapearPagoNaveWg(raw: any, externalId: string): EventoPagoWg {
  const pago = raw?.payment ?? raw;
  const transaccion =
    pago?.transactions?.length === 1 ? pago.transactions[0] : undefined;
  const referencia =
    identificador(pago?.id) ?? identificador(pago?.payment_code);
  const operacion =
    identificador(transaccion?.auth_data?.operation_id) ??
    identificador(pago?.payment_code) ??
    referencia;
  const monto = pago?.amount ?? transaccion?.amount;
  const tipo =
    pago?.payment_method?.type === 'card_payment'
      ? pago.payment_method.card_type
      : undefined;
  const tarjeta =
    tipo === 'DEBIT' ? 'debito' : tipo === 'CREDIT' ? 'credito' : undefined;
  return {
    medio: 'NAVE',
    referencia: referencia ?? operacion,
    operacion,
    importeCentavos:
      monto?.currency === 'ARS' ? importeACentavos(monto.value) : null,
    moneda: typeof monto?.currency === 'string' ? monto.currency : null,
    importeOriginal: typeof monto?.value === 'string' || typeof monto?.value === 'number'
      ? String(monto.value) : null,
    ...(tarjeta ? { tarjeta } : {}),
    identidadVerificada: pago?.external_payment_id === externalId,
  };
}
