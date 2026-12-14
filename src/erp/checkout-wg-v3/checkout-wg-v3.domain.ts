import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type {
  DireccionWgV3,
  SolicitudCotizacionWgV3,
} from './checkout-wg-v3.types';

const fail = (code: string, message: string): never => {
  throw new UnprocessableEntityException({ code, message, retryable: false });
};

export function decimalUnits(
  value: string,
  scale: number,
  field: string,
): bigint {
  const match = /^(0|[1-9]\d{0,29})(?:\.(\d+))?$/.exec(value);
  if (!match || (match[2]?.length ?? 0) > scale)
    fail('VALOR_COMERCIAL_INVALIDO', `${field} no es un decimal valido`);
  return (
    BigInt(match![1]) * 10n ** BigInt(scale) +
    BigInt((match![2] ?? '').padEnd(scale, '0') || '0')
  );
}

export function moneyFromCents(cents: bigint): string {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n)
    fail('VALOR_COMERCIAL_INVALIDO', 'No se puede redondear el importe');
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export function convertirPrecioAPesos4(
  precio: string,
  moneda: string,
  cotizacionDolar?: string,
): {
  unidadesPesos4: bigint;
  precioUnitarioPesos: string;
  monedaOrigen: 'PES' | 'DOL';
  cotizacionDolar: string | null;
} {
  const precio4 = decimalUnits(precio, 4, 'precio MINORISTA');
  if (precio4 <= 0n)
    fail('PRECIO_NO_DETERMINABLE', 'El precio MINORISTA debe ser positivo');
  if (moneda === 'PES')
    return {
      unidadesPesos4: precio4,
      precioUnitarioPesos: formatScale(precio4, 4),
      monedaOrigen: 'PES',
      cotizacionDolar: null,
    };
  if (moneda !== 'DOL' || !cotizacionDolar)
    fail(
      'MONEDA_NO_ADMITIDA',
      `La moneda ${moneda || 'vacia'} no puede cotizarse`,
    );
  const cambio = cotizacionDolar!;
  const cambio4 = decimalUnits(cambio, 4, 'bas_moneda.DOL.cotizacion');
  if (cambio4 <= 0n)
    fail(
      'COTIZACION_DOL_NO_DISPONIBLE',
      'bas_moneda no tiene una cotizacion DOL valida',
    );
  const pesosEnteros = roundHalfUp(precio4 * cambio4, 100000000n);
  return {
    unidadesPesos4: pesosEnteros * 10000n,
    precioUnitarioPesos: pesosEnteros.toString(),
    monedaOrigen: 'DOL',
    cotizacionDolar: cambio,
  };
}

/** Precio unitario final que recibe WG: con IVA y hasta cuatro decimales. */
export function precioConIvaPesos4(
  precioPesos4: bigint,
  alicuota: string,
): bigint {
  const iva2 = decimalUnits(alicuota, 2, 'alicuota');
  if (iva2 > 10000n) fail('PORCENTAJE_INVALIDO', 'IVA fuera de rango');
  return roundHalfUp(precioPesos4 * (10000n + iva2), 10000n);
}

/**
 * Parte del mismo precio final que se envia a WG, para que ambos lados lleguen
 * al mismo renglon. Unico redondeo a centavos, posterior al descuento.
 */
export function subtotalLineaCentavos(
  precioFinalPesos4: bigint,
  cantidad: number,
  descuento: string,
): bigint {
  const descuento2 = decimalUnits(descuento, 2, 'descuento');
  if (descuento2 > 10000n)
    fail('PORCENTAJE_INVALIDO', 'Descuento fuera de rango');
  return roundHalfUp(
    precioFinalPesos4 * BigInt(cantidad) * (10000n - descuento2),
    100n * 10000n,
  );
}

export function formatPrecioWg(precio4: bigint): string {
  return precio4 % 100n === 0n
    ? formatScale(precio4 / 100n, 2)
    : formatScale(precio4, 4);
}

export type MotivoPesoNoDeterminable =
  | 'DESCRIPCION_AUSENTE'
  | 'MARCADOR_NETO_AUSENTE'
  | 'VALOR_NO_INTERPRETABLE'
  | 'VALOR_AMBIGUO'
  | 'VALOR_INVALIDO';
export type PesoNeto =
  | { estado: 'determinado'; miligramos: bigint; fuente: string }
  | { estado: 'no_determinable'; motivo: MotivoPesoNoDeterminable };

const MARCADOR_NETO =
  /(?<![\p{L}\p{N}])(?:peso\s+neto|contenido\s+neto|cont\.?\s*neto|neto)(?![\p{L}\p{N}])\s*[:=-]?\s*/giu;
const VALOR_PESO =
  /^(\d+)(?:([.,])(\d{1,3}))?\s*(kgs?|kilos?|kilogramos?|g|grs?|gramos?)(?![\p{L}\p{N}])/iu;
// "1 kg x 2", "500 g c/u": el valor es por unidad y no el neto del SKU.
const MULTIPLICIDAD = /^\.?\s*(?:[x×*]\s*\d|c\s*\/\s*u|cada\s+un[oa])/iu;

/**
 * Acepta un peso rotulado como neto en la descripcion comercial. En filamentos
 * tambien un tramo completo "| 1kg |", confirmado como neto sin carrete ni
 * embalaje. Nunca usa el SKU ni pesos sueltos en otro texto ("10KG Max.").
 */
export function resolverPesoNeto(
  descripcion: string | null,
  esFilamento = false,
): PesoNeto {
  const bloqueo = (motivo: MotivoPesoNoDeterminable): PesoNeto => ({
    estado: 'no_determinable',
    motivo,
  });
  if (!descripcion?.trim()) return bloqueo('DESCRIPCION_AUSENTE');
  const marcadores = [...descripcion.matchAll(MARCADOR_NETO)];
  if (!marcadores.length) {
    const tramos = esFilamento
      ? descripcion
          .split('|')
          .map((tramo) => tramo.trim())
          .filter((tramo) => VALOR_PESO.exec(tramo)?.[0] === tramo)
      : [];
    if (!tramos.length) return bloqueo('MARCADOR_NETO_AUSENTE');
    const peso = resolverPesoNeto(
      tramos.map((tramo) => `Peso neto ${tramo}`).join(' | '),
    );
    return peso.estado === 'determinado'
      ? { ...peso, fuente: tramos[0] }
      : peso;
  }
  const valores: { miligramos: bigint; fuente: string }[] = [];
  let ambiguo = false;
  for (const marcador of marcadores) {
    const resto = descripcion.slice(marcador.index + marcador[0].length);
    const valor = VALOR_PESO.exec(resto);
    if (!valor) {
      // "2x500 g" describe un pack y contradice a cualquier otro valor.
      if (/^\d+(?:[.,]\d+)?\s*[x×*]\s*\d/iu.test(resto)) ambiguo = true;
      continue;
    }
    const [texto, entero, separador, decimales = '', unidad] = valor;
    const enKilos = /^k/i.test(unidad);
    // "1.000 g" puede ser un kilo o un gramo: no se adivina el separador.
    if (
      MULTIPLICIDAD.test(resto.slice(texto.length)) ||
      (!enKilos && separador && decimales.length === 3)
    ) {
      ambiguo = true;
      continue;
    }
    const milesimas = BigInt(entero + decimales.padEnd(3, '0'));
    valores.push({
      miligramos: enKilos ? milesimas * 1000n : milesimas,
      fuente: marcador[0] + texto,
    });
  }
  if (
    ambiguo ||
    new Set(valores.map(({ miligramos }) => String(miligramos))).size > 1
  )
    return bloqueo('VALOR_AMBIGUO');
  if (!valores.length) return bloqueo('VALOR_NO_INTERPRETABLE');
  if (valores[0].miligramos <= 0n) return bloqueo('VALOR_INVALIDO');
  return { estado: 'determinado', ...valores[0] };
}

const clean = (value: unknown, field: string, max = 120): string => {
  if (typeof value !== 'string')
    throw new BadRequestException(`${field} es requerido`);
  const result = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!result || result.length > max)
    throw new BadRequestException(`${field} es invalido`);
  return result;
};

export function normalizarSolicitudV3(
  raw: SolicitudCotizacionWgV3,
): SolicitudCotizacionWgV3 {
  if (
    !raw ||
    raw.version !== 1 ||
    !['online', 'transfer'].includes(raw.medio) ||
    !['X', 'A', 'B'].includes(raw.factura)
  )
    throw new BadRequestException('Solicitud de cotizacion WG invalida');
  if (
    !Array.isArray(raw.productos) ||
    !raw.productos.length ||
    raw.productos.length > 200
  )
    throw new BadRequestException('productos es invalido');
  const productMap = new Map<string, number>();
  for (const product of raw.productos) {
    // Los espacios perifericos se ignoran solo para comparar; el SKU exacto que
    // recibe WG sale del catalogo. Los interiores forman parte del identificador.
    const sku = typeof product?.sku === 'string' ? product.sku.trim() : '';
    if (
      !sku ||
      sku.length > 256 ||
      /[\r\n\t]/.test(sku) ||
      /^ENV(?:-|$)/i.test(sku) ||
      !Number.isSafeInteger(product.cantidad) ||
      product.cantidad < 1
    )
      throw new BadRequestException(
        'Producto WG invalido; ENV no se admite en items',
      );
    const quantity = (productMap.get(sku) ?? 0) + product.cantidad;
    if (!Number.isSafeInteger(quantity))
      throw new BadRequestException('cantidad es invalida');
    productMap.set(sku, quantity);
  }
  const numero = clean(raw.documento?.numero, 'documento.numero', 20).replace(
    /\D/g,
    '',
  );
  if (!['CUIT', 'DNI'].includes(raw.documento?.tipo) || !numero)
    throw new BadRequestException('documento es invalido');
  const codigoCupon = raw.codigoCupon?.trim().toUpperCase();
  const { codigoCupon: _codigoCupon, ...withoutCoupon } = raw;
  const base = {
    ...withoutCoupon,
    productos: [...productMap]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([sku, cantidad]) => ({ sku, cantidad })),
    documento: { tipo: raw.documento.tipo, numero },
    ...(codigoCupon ? { codigoCupon } : {}),
  };
  if (raw.entrega?.modo === 'pickup')
    return { ...base, entrega: { modo: 'pickup' } };
  if (
    raw.entrega?.modo !== 'shipping' ||
    !Number.isSafeInteger(raw.entrega.revision) ||
    raw.entrega.revision < 1
  )
    throw new BadRequestException('entrega es invalida');
  const d = raw.entrega.direccion;
  const direccion: DireccionWgV3 = {
    calle: clean(d?.calle, 'direccion.calle'),
    numero: d?.sinNumero ? null : clean(d?.numero, 'direccion.numero', 20),
    sinNumero: d?.sinNumero === true,
    localidad: clean(d?.localidad, 'direccion.localidad'),
    departamento: clean(d?.departamento, 'direccion.departamento'),
    provincia: clean(d?.provincia, 'direccion.provincia'),
    pais: clean(d?.pais, 'direccion.pais', 2).toUpperCase(),
    codigoPostal:
      d?.codigoPostal == null
        ? null
        : clean(d.codigoPostal, 'direccion.codigoPostal', 12),
    ...(d?.referencia
      ? { referencia: clean(d.referencia, 'direccion.referencia', 200) }
      : {}),
  };
  const pin = {
    latitud: canonicalCoordinate(raw.entrega.pin?.latitud, -90, 90, 'latitud'),
    longitud: canonicalCoordinate(
      raw.entrega.pin?.longitud,
      -180,
      180,
      'longitud',
    ),
  };
  return {
    ...base,
    entrega: {
      modo: 'shipping',
      direccion,
      pin,
      revision: raw.entrega.revision,
    },
  };
}

function canonicalCoordinate(
  value: unknown,
  min: number,
  max: number,
  field: string,
): string {
  if (typeof value !== 'string' || !/^-?\d{1,3}(?:\.\d{1,7})?$/.test(value))
    throw new BadRequestException(`${field} es invalida`);
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max)
    throw new BadRequestException(`${field} esta fuera de rango`);
  return numeric.toFixed(7).replace(/\.?0+$/, '');
}

export function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function formatScale(value: bigint, scale: number): string {
  const factor = 10n ** BigInt(scale);
  return `${value / factor}.${String(value % factor).padStart(scale, '0')}`;
}
