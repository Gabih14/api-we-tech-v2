import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  decimalUnits,
  moneyFromCents,
  normalizarSolicitudV3,
  subtotalLineaCentavos,
} from '../checkout-wg-v3/checkout-wg-v3.domain';
import type {
  CotizacionWgV3,
  SolicitudCotizacionWgV3,
} from '../checkout-wg-v3/checkout-wg-v3.types';
import type { ClientePedidoERP } from '../contracts/pedido-erp';
import type { AltaPedidoWg } from '../wg/wg-contracts';
import { fechaPedidoWg, mapearClienteWg } from '../wg/wg-order.mapper';
import type {
  PresupuestoCongeladoWg,
  SolicitudIntentoPresupuestoWg,
} from './checkout-wg.types';

const VIGENCIA_MAXIMA_MS = 30_000;
// La cotizacion usa el reloj de Node y el intento el de MySQL.
const DESFASE_RELOJ_MS = 5_000;
// Mismo limite que los mappers de ALTA y COBRO existentes.
const MAX_CENTAVOS = BigInt(Math.floor(Number.MAX_SAFE_INTEGER / 10000));
const CAMPOS_CLIENTE = [
  'razonSocial',
  'apellido',
  'nombres',
  'condicionIva',
  'email',
  'telefono',
  'domicilio',
  'localidad',
  'provincia',
] as const;

const invalida = (message: string): never => {
  throw new BadRequestException({
    code: 'SOLICITUD_INTENTO_INVALIDA',
    message,
    retryable: false,
  });
};
const noReservable = (message: string): never => {
  throw new UnprocessableEntityException({
    code: 'PRESUPUESTO_NO_RESERVABLE',
    message,
    retryable: false,
  });
};
const soloCampos = (value: unknown, campos: readonly string[]) => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalida('Solicitud de intento WG invalida');
  // Un importe, peso o precio enviado por el navegador se rechaza, no se ignora.
  const ajeno = Object.keys(value as object).find((k) => !campos.includes(k));
  if (ajeno) invalida(`Campo no admitido: ${ajeno.slice(0, 40)}`);
};

export function normalizarSolicitudPresupuestoWg(
  raw: SolicitudIntentoPresupuestoWg,
): SolicitudIntentoPresupuestoWg {
  soloCampos(raw, ['version', 'cotizacionId', 'solicitud', 'cliente']);
  soloCampos(raw.solicitud, [
    'version',
    'productos',
    'medio',
    'factura',
    'documento',
    'codigoCupon',
    'entrega',
  ]);
  soloCampos(raw.cliente, CAMPOS_CLIENTE);
  if (
    raw.version !== 2 ||
    typeof raw.cotizacionId !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(raw.cotizacionId)
  )
    invalida('Solicitud de intento WG invalida');
  const solicitud: SolicitudCotizacionWgV3 = normalizarSolicitudV3(
    raw.solicitud,
  );
  const cliente: SolicitudIntentoPresupuestoWg['cliente'] = {};
  for (const campo of CAMPOS_CLIENTE) {
    const valor: unknown = raw.cliente[campo];
    if (valor === undefined || valor === null || valor === '') continue;
    if (
      typeof valor !== 'string' ||
      !valor.trim() ||
      valor.length > 200 ||
      /[\r\n\t]/.test(valor)
    )
      invalida(`cliente.${campo} es invalido`);
    Object.assign(cliente, { [campo]: (valor as string).trim() });
  }
  if (!cliente.razonSocial && !(cliente.apellido && cliente.nombres))
    invalida('Falta el nombre o la razon social del cliente');
  if (
    cliente.condicionIva &&
    !['CF', 'RM', 'RI', 'EX', 'NC'].includes(cliente.condicionIva)
  )
    invalida('cliente.condicionIva es invalida');
  const result: SolicitudIntentoPresupuestoWg = {
    version: 2,
    cotizacionId: raw.cotizacionId,
    solicitud,
    cliente,
  };
  clienteAlta(result); // Documento invalido: antes de crear el intento.
  return result;
}

function clienteAlta({
  cliente,
  solicitud,
}: SolicitudIntentoPresupuestoWg): AltaPedidoWg['cliente'] {
  const completo: ClientePedidoERP = {
    ...cliente,
    documento: solicitud.documento,
  };
  try {
    // Sin claves undefined: lo enviado debe ser identico a lo persistido en JSON.
    return Object.fromEntries(
      Object.entries(mapearClienteWg(completo)).filter(
        ([, valor]) => valor !== undefined,
      ),
    );
  } catch {
    return invalida('documento es invalido');
  }
}

/**
 * Congela el presupuesto V3 y el cuerpo exacto del ALTA que se enviara a WG. No
 * recalcula importes: comprueba que los renglones reproduzcan el total aceptado.
 */
export function congelarPresupuestoWg(
  solicitud: SolicitudIntentoPresupuestoWg,
  presupuesto: CotizacionWgV3,
  externalId: string,
  ahora: number,
): PresupuestoCongeladoWg {
  const compra = solicitud.solicitud;
  const emitida = Date.parse(presupuesto.emitidaEn);
  const vence = Date.parse(presupuesto.venceEn);
  if (
    presupuesto.contrato !== 'WG_COTIZACION_V1' ||
    presupuesto.version !== 1 ||
    presupuesto.cotizacionId !== solicitud.cotizacionId ||
    presupuesto.moneda !== 'PES' ||
    presupuesto.medio !== compra.medio ||
    presupuesto.factura !== compra.factura ||
    (presupuesto.entrega === null) !== (compra.entrega.modo === 'pickup') ||
    !Number.isSafeInteger(emitida) ||
    !Number.isSafeInteger(vence) ||
    emitida > ahora + DESFASE_RELOJ_MS ||
    vence <= emitida ||
    vence - emitida > VIGENCIA_MAXIMA_MS
  )
    noReservable('El presupuesto no corresponde a la solicitud');
  if (vence <= ahora)
    throw new ConflictException({
      code: 'COTIZACION_VENCIDA',
      message: 'El presupuesto vencio. Pedi uno nuevo.',
      retryable: false,
    });

  const { items, envio } = presupuesto.contratoWg;
  if (!items.length || items.length > 200)
    noReservable('Cantidad de renglones no admitida por WG');
  let productos = 0n;
  for (const { item, cantidad, precio, ajuste } of items) {
    if (!item.trim() || item.length > 20)
      noReservable('SKU no admitido por WG');
    if (
      !Number.isSafeInteger(cantidad) ||
      cantidad < 1 ||
      ajuste > 0 ||
      ajuste < -100
    )
      noReservable('Renglon no admitido por WG');
    productos += subtotalLineaCentavos(
      decimalUnits(precio, 4, 'precio'),
      cantidad,
      String(0 - ajuste),
    );
  }
  const total = productos + decimalUnits(envio.costo, 2, 'envio');
  if (
    total.toString() !== presupuesto.totalCentavos ||
    productos.toString() !== presupuesto.subtotalProductosCentavos
  )
    noReservable('Los renglones WG no reproducen el total del presupuesto');
  if (total <= 0n || total > MAX_CENTAVOS)
    noReservable('Importe total no admitido');
  const cupon = compra.codigoCupon ?? null;
  if (cupon && cupon.length > 40) noReservable('Cupon demasiado largo para WG');

  return {
    alcance: 'PRESUPUESTO_V3',
    moneda: 'PES',
    observadoEnMs: String(emitida),
    vigenteHastaMs: String(vence),
    totalCentavos: total.toString(),
    presupuesto: structuredClone(presupuesto),
    alta: {
      origen: 'tienda',
      externalId,
      fecha: fechaPedidoWg(new Date(ahora)),
      factura: compra.factura,
      cliente: clienteAlta(solicitud),
      items: structuredClone(items),
      // Los ajustes por renglon ya incluyen cupon, cantidad y combo.
      descuento: { porcentaje: 0, cupon },
      envio: {
        modo: compra.entrega.modo === 'pickup' ? 'retira' : 'envio',
        direccion: direccionTextual(compra),
        transporte: null, // Sin codigo confirmado por WG.
        costo: envio.costo,
      },
      pago: {
        medio: compra.medio === 'online' ? 'NAVE' : 'TRANSFERENCIA',
        estado: 'pendiente',
        importe: moneyFromCents(total),
      },
      reservar: true,
      notas: '',
      vendedor: 'WEB',
    },
  };
}

function direccionTextual({ entrega }: SolicitudCotizacionWgV3): string {
  if (entrega.modo === 'pickup') return '';
  const d = entrega.direccion;
  return [
    `${d.calle} ${d.sinNumero ? 's/n' : d.numero}`,
    d.localidad,
    d.departamento,
    d.provincia,
    d.codigoPostal && `CP ${d.codigoPostal}`,
    d.referencia && `Ref: ${d.referencia}`,
  ]
    .filter(Boolean)
    .join(', ');
}
