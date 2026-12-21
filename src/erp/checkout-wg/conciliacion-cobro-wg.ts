import type { PedidoD2Wg, RespuestaD2Wg } from '../wg/wg-d2-contracts';
import { objetoWg } from '../wg/wg-api-error';
import { mapearPedidoD2Wg } from '../wg/wg-d2.mapper';
import type { PagoVerificadoCheckoutWg } from './checkout-wg-financiero.entity';

/** Evaluacion interna, no un nuevo contrato remoto ni una orden de despacho. */
export interface ObservacionConciliacionCobroWg {
  tipo: 'PENDIENTE' | 'REVISION' | 'OBSERVADO_SIN_ATRIBUCION';
  motivo: string;
  externalId: string;
  operacionLocal: string;
  importeEsperadoCentavos: string;
  aplicadoConfirmado: false;
  autorizaReenvio: false;
  pedido?: PedidoD2Wg;
  totalFacturaCoincide?: boolean;
}

/** Saldo cero, factura y cobro.numero NO demuestran aplicacion de nuestra operacion.
 * Reutiliza D2.1; no interpreta campos nuevos de operacion/moneda/reemplazos.
 * Sin persistencia: no sobrescribe la ultima observacion valida con un error.
 */
export function evaluarConciliacionCobroWg(
  local: Pick<
    PagoVerificadoCheckoutWg,
    'externalId' | 'operacion' | 'importeCentavos'
  >,
  respuesta: RespuestaD2Wg,
): ObservacionConciliacionCobroWg {
  if (
    !/^test-[a-f0-9]{32}$/.test(local.externalId) ||
    !/^[A-Za-z0-9._:-]{1,64}$/.test(local.operacion) ||
    !/^[1-9]\d{0,31}$/.test(local.importeCentavos)
  )
    throw new Error('Identidad financiera local no verificable');
  const base = {
    externalId: local.externalId,
    operacionLocal: local.operacion,
    importeEsperadoCentavos: local.importeCentavos,
    aplicadoConfirmado: false as const,
    autorizaReenvio: false as const,
  };
  const detalle = objetoWg(objetoWg(respuesta.cuerpo)?.detalle);
  if (detalle?.pagadoSinStock === true)
    return { ...base, tipo: 'REVISION', motivo: 'pagado_sin_stock' };
  if (detalle?.caminoViejo === true || detalle?.pagoNoCubre === true)
    return {
      ...base,
      tipo: 'REVISION',
      motivo: 'pago_requiere_revision_en_wg',
    };
  if (respuesta.status === 404 && detalle?.pagoGuardado === true)
    return { ...base, tipo: 'PENDIENTE', motivo: 'pago_guardado_no_atribuido' };
  if (
    respuesta.status === undefined ||
    [408, 423, 429].includes(respuesta.status) ||
    respuesta.status >= 500
  )
    return { ...base, tipo: 'PENDIENTE', motivo: 'consulta_no_confirmada' };
  if (respuesta.status !== 200)
    return { ...base, tipo: 'REVISION', motivo: 'consulta_rechazada' };
  const mapeo = mapearPedidoD2Wg(respuesta.cuerpo, {
    externalId: local.externalId,
    erpCaminoLocal: 'WG',
  });
  if (mapeo.tipo === 'INVALIDO')
    return {
      ...base,
      tipo: 'REVISION',
      motivo: 'identidad_remota_no_verificable',
    };
  if (mapeo.dato.ambito === 'HISTORICO_NG' || mapeo.tipo === 'REVISION')
    return {
      ...base,
      tipo: 'REVISION',
      motivo: 'pedido_remoto_requiere_revision',
      pedido: mapeo.dato,
    };
  const factura = mapeo.dato.factura;
  const total =
    factura.estado === 'VALIDO' && factura.valor.total.estado === 'VALIDO'
      ? /^(\d{1,30})(?:\.(\d{1,2}))?$/.exec(factura.valor.total.valor)
      : null;
  return {
    ...base,
    tipo: 'OBSERVADO_SIN_ATRIBUCION',
    motivo: 'contrato_no_atribuye_operacion_importe_y_moneda',
    pedido: mapeo.dato,
    ...(total
      ? {
          totalFacturaCoincide:
            BigInt(total[1] + (total[2] ?? '').padEnd(2, '0')) ===
            BigInt(local.importeCentavos),
        }
      : {}),
  };
}
