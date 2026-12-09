import type { EventoPagoWg } from './erp-outbox.entity';
import { importeACentavos } from '../wg/wg-payment';

export function normalizarEventoPago(evento: EventoPagoWg): EventoPagoWg {
  return {
    medio: evento.medio,
    referencia: evento.referencia,
    operacion: evento.operacion,
    importeCentavos: evento.importeCentavos,
    ...(evento.moneda !== undefined ? { moneda: evento.moneda } : {}),
    ...(evento.importeOriginal !== undefined
      ? { importeOriginal: evento.importeOriginal }
      : {}),
    ...(evento.tarjeta ? { tarjeta: evento.tarjeta } : {}),
    ...(evento.fueraDeTermino ? { fueraDeTermino: true } : {}),
    identidadVerificada: evento.identidadVerificada,
  };
}

/** La identidad económica no incluye el cuerpo HTTP ni el motivo de revisión. */
export function identidadEconomica(evento: EventoPagoWg) {
  const moneda =
    evento.moneda === undefined
      ? evento.importeCentavos !== null
        ? 'ARS'
        : null
      : evento.moneda;
  const original = evento.importeOriginal;
  return {
    medio: evento.medio,
    referencia: evento.referencia,
    operacion: evento.operacion,
    moneda,
    importe:
      evento.importeCentavos ??
      (original == null ? null : (importeACentavos(original) ?? original)),
    tarjeta: evento.tarjeta ?? null,
    identidadVerificada: evento.identidadVerificada,
  };
}
