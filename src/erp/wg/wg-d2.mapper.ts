import { ESTADOS_PEDIDO_ERP } from '../contracts/pedido-erp';
import { objetoWg } from './wg-api-error';
import { validarExternalIdWg } from './wg-order.mapper';
import type {
  ComprobanteVigenteD2Wg,
  CobroD2Wg,
  ContextoPedidoD2Wg,
  DatoNoConfirmadoWg,
  DatoWg,
  DecimalWg,
  DocumentoD2Wg,
  MapeoD2Wg,
  OperacionD2Wg,
  PedidoD2Wg,
  RespuestaD2Wg,
  ResultadoD2Wg,
  SolicitudCancelarD2Wg,
  SolicitudLiberarD2Wg,
} from './wg-d2-contracts';

export function decimalExactoD2Wg(valor: unknown): DecimalWg | undefined {
  if (typeof valor === 'number') {
    if (!Number.isSafeInteger(valor) || Object.is(valor, -0)) return undefined;
    return String(valor) as DecimalWg;
  }
  return typeof valor === 'string' && /^-?\d+(?:\.\d+)?$/.test(valor)
    ? (valor as DecimalWg)
    : undefined;
}

function texto(valor: unknown): string | undefined {
  return typeof valor === 'string' && valor.trim() ? valor : undefined;
}
function identificador(valor: unknown): string | undefined {
  return (
    texto(valor) ??
    (typeof valor === 'number' && Number.isSafeInteger(valor) && valor >= 0
      ? String(valor)
      : undefined)
  );
}
const booleano = (valor: unknown) =>
  typeof valor === 'boolean' ? valor : undefined;
const minutos = (valor: unknown) =>
  typeof valor === 'number' && Number.isSafeInteger(valor) && valor > 0
    ? valor
    : undefined;

function lector(incidencias: string[]) {
  return function campo<T>(
    body: Record<string, unknown>,
    key: string,
    parsear: (v: unknown) => T | undefined,
    prefijo = '',
  ): DatoWg<T> {
    if (!Object.hasOwn(body, key)) return { estado: 'AUSENTE' };
    if (body[key] === null) return { estado: 'NULO' };
    const valor = parsear(body[key]);
    if (valor === undefined) {
      incidencias.push(prefijo + key + ':invalido');
      return { estado: 'INVALIDO' };
    }
    return { estado: 'VALIDO', valor };
  };
}

function documento(
  valor: unknown,
  incidencias: string[],
  ruta: string,
): DocumentoD2Wg | undefined {
  const body = objetoWg(valor);
  if (!body) return undefined;
  const campo = lector(incidencias);
  const doc = {
    tipo: campo(body, 'tipo', texto, ruta),
    comprobante: campo(body, 'comprobante', texto, ruta),
    numero: campo(body, 'numero', identificador, ruta),
    total: campo(body, 'total', decimalExactoD2Wg, ruta),
    cae: campo(body, 'cae', identificador, ruta),
    vencimientoCae: campo(body, 'vencimientoCae', texto, ruta),
  };
  if (doc.tipo.estado !== 'VALIDO' || doc.comprobante.estado !== 'VALIDO')
    incidencias.push(ruta + 'identificacion_incompleta');
  return doc;
}

function noConfirmado(
  body: Record<string, unknown>,
  key: string,
  incidencias: string[],
): DatoNoConfirmadoWg {
  if (!Object.hasOwn(body, key)) return { estado: 'AUSENTE' };
  const raw = body[key];
  if (raw === null) return { estado: 'NULO' };
  incidencias.push(key + ':esquema_no_confirmado');
  if (typeof raw === 'number' && !Number.isSafeInteger(raw))
    return { estado: 'INVALIDO' };
  const decimal = decimalExactoD2Wg(raw);
  return {
    estado: 'NO_CONFIRMADO',
    forma: Array.isArray(raw) ? 'arreglo' : typeof raw,
    ...(decimal !== undefined ? { decimalObservado: decimal } : {}),
  };
}

function listaCobros(
  valor: unknown,
  externalId: string,
  incidencias: string[],
): CobroD2Wg[] | undefined {
  if (!Array.isArray(valor)) return undefined;
  const campo = lector(incidencias);
  const resultado: CobroD2Wg[] = [];
  for (const [indice, raw] of valor.entries()) {
    const body = objetoWg(raw);
    if (!body) {
      incidencias.push(`cobros.${indice}:invalido`);
      return undefined;
    }
    const prefijo = `cobros.${indice}.`;
    const cobro: CobroD2Wg = {
      pedidoExternalId: externalId,
      numero: campo(body, 'numero', identificador, prefijo),
      operacion: campo(
        body,
        'operacion',
        (v) => {
          const value = texto(v);
          return value && /^[A-Za-z0-9._:-]{1,64}$/.test(value)
            ? value
            : undefined;
        },
        prefijo,
      ),
      importe: campo(body, 'importe', decimalExactoD2Wg, prefijo),
      medio: campo(
        body,
        'medio',
        (v) => (v === 'NAVE' || v === 'TRANSFERENCIA' ? v : undefined),
        prefijo,
      ),
    };
    if (
      cobro.numero.estado !== 'VALIDO' ||
      cobro.operacion.estado !== 'VALIDO' ||
      cobro.importe.estado !== 'VALIDO' ||
      cobro.medio.estado !== 'VALIDO'
    )
      incidencias.push(`${prefijo}atribucion_incompleta`);
    resultado.push(cobro);
  }
  return resultado;
}

function comparar(a: DecimalWg, b: DecimalWg): number {
  const [ae, ad = ''] = a.split('.'),
    [be, bd = ''] = b.split('.');
  const escala = Math.max(ad.length, bd.length);
  const entero = (e: string, d: string) =>
    BigInt(
      (e.startsWith('-') ? '-' : '') +
        e.replace('-', '') +
        d.padEnd(escala, '0'),
    );
  const uno = entero(ae, ad),
    dos = entero(be, bd);
  return uno < dos ? -1 : uno > dos ? 1 : 0;
}

function situacionSaldo(
  factura: PedidoD2Wg['factura'],
  saldo: PedidoD2Wg['saldo'],
): PedidoD2Wg['situacionSaldo'] {
  if (saldo.estado !== 'VALIDO') return 'DESCONOCIDA';
  if (comparar(saldo.valor, '0' as DecimalWg) < 0) return 'SALDO_A_FAVOR';
  if (comparar(saldo.valor, '0' as DecimalWg) === 0) return 'SIN_SALDO';
  if (factura.estado !== 'VALIDO' || factura.valor.total.estado !== 'VALIDO')
    return 'DESCONOCIDA';
  const comparacion = comparar(saldo.valor, factura.valor.total.valor);
  return comparacion === 0
    ? 'PENDIENTE'
    : comparacion < 0
      ? 'PARCIAL'
      : 'INCONSISTENTE';
}

export function mapearPedidoD2Wg(
  raw: unknown,
  contexto: ContextoPedidoD2Wg,
): MapeoD2Wg<PedidoD2Wg> {
  validarExternalIdWg(contexto.externalId);
  const body = objetoWg(raw),
    ref = objetoWg(body?.pedido);
  if (
    !body ||
    !ref ||
    ref.origen !== 'tienda' ||
    ref.externalId !== contexto.externalId
  )
    return {
      tipo: 'INVALIDO',
      incidencias: ['pedido:identidad_no_verificable'],
    };
  const incidencias: string[] = [];
  const campo = lector(incidencias);
  const caminoViejo = campo(body, 'caminoViejo', booleano);
  const historico =
    contexto.erpCaminoLocal === 'NG' ||
    (caminoViejo.estado === 'VALIDO' && caminoViejo.valor);
  const doc = (key: string) =>
    campo(body, key, (v) => documento(v, incidencias, key + '.'));
  const id = campo(
    ref,
    'id',
    (v) =>
      typeof v === 'number' &&
      Number.isSafeInteger(v) &&
      v >= (historico ? 0 : 1)
        ? String(v)
        : undefined,
    'pedido.',
  );
  if (!historico && id.estado !== 'VALIDO')
    incidencias.push('pedido.id:requerido_para_wg');
  const estado = campo(body, 'estado', (v) =>
    ESTADOS_PEDIDO_ERP.find((e) => e === v),
  );
  if (estado.estado !== 'VALIDO') incidencias.push('estado:requerido');
  if (body.error) incidencias.push('respuesta:error_remoto');
  const factura = doc('factura'),
    saldo = campo(body, 'saldo', decimalExactoD2Wg);
  const dato: PedidoD2Wg = {
    externalId: contexto.externalId,
    id,
    caminoViejo,
    ambito: historico ? 'HISTORICO_NG' : 'WG',
    mutaciones: historico
      ? 'PROHIBIDAS_HISTORICO'
      : 'NO_AUTORIZADAS_POR_ESTE_CONTRATO',
    estado,
    reserva: {
      vence: campo(body, 'reservaVence', texto),
      minutos: campo(body, 'reservaMinutos', minutos),
      vencida: campo(body, 'reservaVencida', booleano),
      pagoAVerificar: campo(body, 'pagoAVerificar', booleano),
    },
    factura,
    saldo,
    moneda: 'NO_CONFIRMADA_POR_ESTE_CONTRATO',
    situacionSaldo: situacionSaldo(factura, saldo),
    cobro: campo(body, 'cobro', (v) => {
      const c = objetoWg(v);
      if (!c) return undefined;
      const numero = campo(c, 'numero', identificador, 'cobro.');
      if (numero.estado !== 'VALIDO')
        incidencias.push('cobro.numero:requerido');
      return { numero };
    }),
    cobros: campo(body, 'cobros', (v) =>
      listaCobros(v, contexto.externalId, incidencias),
    ),
    notaCredito: doc('notaCredito'),
    reemplazaA: doc('reemplazaA'),
    caePendiente: campo(body, 'caePendiente', booleano),
    devolucion: {
      aDevolver: noConfirmado(body, 'aDevolver', incidencias),
      dineroDevuelto: 'NO_ACREDITADO_POR_ESTE_CONTRATO',
    },
    plataARevisar: campo(body, 'plataARevisar', (v) =>
      Array.isArray(v) ? { cantidad: v.length } : undefined,
    ),
  };
  if (
    dato.plataARevisar.estado === 'VALIDO' &&
    dato.plataARevisar.valor.cantidad
  )
    incidencias.push('plataARevisar:requiere_revision');
  if (dato.situacionSaldo === 'INCONSISTENTE')
    incidencias.push('saldo:supera_total_factura');
  if (
    factura.estado === 'VALIDO' &&
    factura.valor.total.estado === 'VALIDO' &&
    comparar(factura.valor.total.valor, '0' as DecimalWg) < 0
  )
    incidencias.push('factura.total:negativo_requiere_revision');
  if (
    estado.estado === 'VALIDO' &&
    ['facturado', 'entregado'].includes(estado.valor) &&
    factura.estado !== 'VALIDO'
  )
    incidencias.push('factura:requerida_para_estado');
  return {
    tipo: incidencias.length ? 'REVISION' : 'VALIDO',
    dato,
    incidencias,
  };
}

export function mapearComprobanteVigenteD2Wg(
  raw: unknown,
  externalId: string,
): MapeoD2Wg<ComprobanteVigenteD2Wg> {
  validarExternalIdWg(externalId);
  const body = objetoWg(raw);
  if (!body)
    return { tipo: 'INVALIDO', incidencias: ['vigente:respuesta_invalida'] };
  const incidencias: string[] = [],
    campo = lector(incidencias);
  const dato = {
    externalIdConsultado: externalId,
    original: campo(body, 'original', (v) =>
      documento(v, incidencias, 'original.'),
    ),
    vigente: campo(body, 'vigente', (v) =>
      documento(v, incidencias, 'vigente.'),
    ),
    pases: noConfirmado(body, 'pases', incidencias),
    numeroReusado: campo(body, 'numeroReusado', booleano),
  };
  if (dato.vigente.estado !== 'VALIDO') incidencias.push('vigente:requerido');
  return {
    tipo: incidencias.length ? 'REVISION' : 'VALIDO',
    dato,
    incidencias,
  };
}

function exigirSolicitudWg(contexto: ContextoPedidoD2Wg, pedido: PedidoD2Wg) {
  validarExternalIdWg(contexto.externalId);
  if (
    contexto.erpCaminoLocal !== 'WG' ||
    pedido.externalId !== contexto.externalId ||
    pedido.ambito !== 'WG' ||
    pedido.id.estado !== 'VALIDO' ||
    pedido.estado.estado !== 'VALIDO' ||
    pedido.caminoViejo.estado === 'INVALIDO' ||
    pedido.caminoViejo.estado === 'NULO' ||
    (pedido.caminoViejo.estado === 'VALIDO' && pedido.caminoViejo.valor)
  )
    throw new Error(
      'Solicitud WG no permitida para identidad histórica o no verificable',
    );
}

export function solicitudLiberarD2Wg(
  contexto: ContextoPedidoD2Wg,
  pedido: PedidoD2Wg,
): SolicitudLiberarD2Wg {
  exigirSolicitudWg(contexto, pedido);
  return {
    operacion: 'LIBERAR',
    externalId: contexto.externalId,
    contratoCuerpo: 'PENDIENTE_CONFIRMACION',
  };
}

export function solicitudCancelarD2Wg(
  contexto: ContextoPedidoD2Wg,
  pedido: PedidoD2Wg,
  motivo: unknown,
): SolicitudCancelarD2Wg {
  exigirSolicitudWg(contexto, pedido);
  if (
    typeof motivo !== 'string' ||
    [...motivo.trim()].length < 3 ||
    [...motivo].length > 300
  )
    throw new Error('Motivo WG inválido: debe contener de 3 a 300 caracteres');
  return {
    operacion: 'CANCELAR',
    externalId: contexto.externalId,
    cuerpo: { motivo },
  };
}

export function clasificarRespuestaD2Wg(
  operacion: OperacionD2Wg,
  respuesta: RespuestaD2Wg,
  contexto: ContextoPedidoD2Wg,
): ResultadoD2Wg {
  validarExternalIdWg(contexto.externalId);
  const { status } = respuesta,
    escritura = operacion !== 'CONSULTAR';
  const body = objetoWg(respuesta.cuerpo),
    detalle = objetoWg(body?.detalle);
  const senales: ResultadoD2Wg['senales'] = [];
  if (body?.caminoViejo === true || detalle?.caminoViejo === true)
    senales.push('CAMINO_VIEJO');
  if (detalle?.pagoGuardado === true) senales.push('PAGO_GUARDADO');
  if (detalle?.pagadoSinStock === true) senales.push('PAGADO_SIN_STOCK');
  if (detalle?.sinPedidos === true) senales.push('SIN_PEDIDOS');
  const resultado = (
    tipo: ResultadoD2Wg['tipo'],
    motivo: string,
    siguiente: ResultadoD2Wg['siguiente'],
    pedido?: PedidoD2Wg,
  ): ResultadoD2Wg => ({
    tipo,
    motivo,
    siguiente,
    reenvioAutomatico: false,
    senales,
    ...(status !== undefined ? { status } : {}),
    ...(pedido ? { pedido } : {}),
  });
  if (
    escritura &&
    (contexto.erpCaminoLocal === 'NG' ||
      body?.caminoViejo === true ||
      detalle?.caminoViejo === true)
  )
    return resultado('RECHAZO', 'historico_solo_lectura', 'REVISION_HUMANA');
  if (detalle?.caminoViejo === true)
    return resultado('REVISION', 'historico_solo_lectura', 'REVISION_HUMANA');
  if (detalle?.pagoGuardado === true || detalle?.pagadoSinStock === true)
    return resultado(
      'REVISION',
      'pago_conservado_no_reenviar',
      'REVISION_HUMANA',
    );
  if (
    status === undefined ||
    !Number.isInteger(status) ||
    status < 100 ||
    status > 599
  )
    return resultado(
      escritura ? 'AMBIGUO' : 'REINTENTABLE',
      'sin_respuesta_verificable',
      escritura ? 'CONSULTAR' : 'ESPERAR',
    );
  if (
    [401, 403].includes(status) ||
    (status === 503 && body?.ocupado !== true && body?.sinBase !== true)
  )
    return resultado(
      'BLOQUEADO',
      'configuracion_o_permisos',
      'CORREGIR_CONFIGURACION',
    );
  if (status === 404)
    return resultado(
      detalle?.sinPedidos === true ? 'BLOQUEADO' : 'RECHAZO',
      detalle?.sinPedidos === true ? 'base_sin_pedidos' : 'no_encontrado',
      'REVISION_HUMANA',
    );
  if (status === 423 || (status === 409 && body?.bloqueo === true))
    return resultado('REINTENTABLE', 'espera_requerida', 'ESPERAR');
  if ([409, 422].includes(status))
    return resultado('RECHAZO', 'rechazo_contractual', 'REVISION_HUMANA');
  if (
    status === 429 ||
    (status === 503 && (body?.ocupado === true || body?.sinBase === true))
  )
    return resultado('REINTENTABLE', 'espera_requerida', 'ESPERAR');
  if (status >= 500 || (status >= 200 && status < 400 && status !== 200))
    return resultado(
      escritura ? 'AMBIGUO' : 'REINTENTABLE',
      'resultado_no_confirmado',
      escritura ? 'CONSULTAR' : 'ESPERAR',
    );
  if (status !== 200)
    return resultado('RECHAZO', 'respuesta_no_admitida', 'REVISION_HUMANA');
  const mapeo = mapearPedidoD2Wg(respuesta.cuerpo, contexto);
  if (mapeo.tipo === 'INVALIDO')
    return resultado(
      escritura ? 'AMBIGUO' : 'REVISION',
      'respuesta_sin_identidad',
      escritura ? 'CONSULTAR' : 'REVISION_HUMANA',
    );
  if (mapeo.tipo === 'REVISION')
    return resultado(
      'REVISION',
      'datos_incompletos_o_no_confirmados',
      'REVISION_HUMANA',
      mapeo.dato,
    );
  if (escritura) {
    // "cancelado" no acredita una NC única, la liberación ni un reintegro.
    return resultado(
      'REVISION',
      'efecto_de_mutacion_pendiente_de_contrato',
      'REVISION_HUMANA',
      mapeo.dato,
    );
  }
  return resultado(
    'EXITO',
    'consulta_verificada_sin_autorizar_mutaciones',
    'NINGUNA',
    mapeo.dato,
  );
}
