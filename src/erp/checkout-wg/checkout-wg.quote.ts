import { BadRequestException } from '@nestjs/common';
import { mapearItemCatalogoWg } from '../wg/wg-catalogo.mapper';
import { objetoWg } from '../wg/wg-api-error';
import type {
  CotizacionCheckoutWg,
  SnapshotPreciosCheckoutWg,
  SolicitudIntentoCheckoutWg,
} from './checkout-wg.types';

const invalid = (): never => {
  throw new BadRequestException('Cotizacion WG no verificable');
};
const MAX_CENTAVOS = 10n ** 32n - 1n;
export function normalizarSolicitudCheckoutWg(
  raw: SolicitudIntentoCheckoutWg,
): SolicitudIntentoCheckoutWg {
  if (
    !raw ||
    Object.keys(raw).some((k) => !['productos', 'medio'].includes(k)) ||
    !['online', 'transfer'].includes(raw.medio) ||
    !Array.isArray(raw.productos) ||
    !raw.productos.length ||
    raw.productos.length > 200
  )
    invalid();
  const cantidades = new Map<string, bigint>();
  for (const p of raw.productos) {
    if (
      !p ||
      Object.keys(p).some((k) => !['sku', 'cantidad'].includes(k)) ||
      typeof p.sku !== 'string' ||
      !p.sku.trim() ||
      p.sku !== p.sku.trim() ||
      p.sku.length > 20 ||
      !Number.isSafeInteger(p.cantidad) ||
      p.cantidad < 1
    )
      invalid();
    const sum = (cantidades.get(p.sku) ?? 0n) + BigInt(p.cantidad);
    if (sum > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
    cantidades.set(p.sku, sum);
  }
  return {
    medio: raw.medio,
    productos: [...cantidades]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([sku, cantidad]) => ({ sku, cantidad: Number(cantidad) })),
  };
}
function unidades(text: string, escala: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match || (match[2]?.length ?? 0) > escala) invalid();
  return (
    BigInt(match![1]) * 10n ** BigInt(escala) +
    BigInt((match![2] ?? '').padEnd(escala, '0') || '0')
  );
}
export function cotizarCheckoutWg(
  solicitud: SolicitudIntentoCheckoutWg,
  snapshot: SnapshotPreciosCheckoutWg,
  ahora: number,
): CotizacionCheckoutWg {
  solicitud = normalizarSolicitudCheckoutWg(solicitud);
  if (
    !snapshot ||
    !Array.isArray(snapshot.items) ||
    snapshot.items.length > 10000 ||
    typeof snapshot.moneda !== 'string' ||
    !/^[A-Z][A-Z0-9_-]{0,15}$/.test(snapshot.moneda) ||
    !Number.isSafeInteger(snapshot.observadoEnMs) ||
    !Number.isSafeInteger(snapshot.vigenteHastaMs) ||
    snapshot.observadoEnMs < 0 ||
    snapshot.observadoEnMs > ahora ||
    snapshot.vigenteHastaMs <= ahora ||
    snapshot.vigenteHastaMs <= snapshot.observadoEnMs ||
    snapshot.vigenteHastaMs - snapshot.observadoEnMs > 30000
  )
    invalid();
  const items = new Map<string, unknown>();
  for (const raw of snapshot.items) {
    const parsed = mapearItemCatalogoWg(raw);
    if (items.has(parsed.id)) invalid();
    items.set(parsed.id, raw);
  }
  let total = 0n;
  const lineas = solicitud.productos.map((p) => {
    const raw = objetoWg(items.get(p.sku));
    if (!raw) invalid();
    const item = mapearItemCatalogoWg(raw);
    const price = item.precios.MINORISTA;
    if (
      !item.visible ||
      item.esPadre ||
      item.discontinuado ||
      !price ||
      price.moneda !== snapshot.moneda
    )
      invalid();
    const unitario = unidades(price.precio, 4);
    if (unitario <= 0n) invalid();
    const stock = raw!.disponibleWeb;
    if (
      !(
        typeof stock === 'string' ||
        (typeof stock === 'number' && Number.isSafeInteger(stock) && stock >= 0)
      )
    )
      invalid();
    if (unidades(String(stock), 6) < BigInt(p.cantidad) * 1000000n) invalid();
    // Precio WG admite cuatro decimales; entero exacto y half-up al centavo por SKU.
    const subtotal = (unitario * BigInt(p.cantidad) + 50n) / 100n;
    if (subtotal <= 0n || (total += subtotal) > MAX_CENTAVOS) invalid();
    return {
      ...p,
      precio: price.precio,
      subtotalCentavos: subtotal.toString(),
    };
  });
  return {
    lista: 'MINORISTA',
    moneda: snapshot.moneda,
    alcance: 'PRODUCTOS_SIN_AJUSTES',
    observadoEnMs: String(snapshot.observadoEnMs),
    vigenteHastaMs: String(snapshot.vigenteHastaMs),
    lineas,
    totalCentavos: total.toString(),
  };
}

/** Hora Mendoza documentada o ISO con zona explícita; no usa la zona del host. */
export function instanteReservaWg(raw: string): number | undefined {
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
    ? raw.replace(' ', 'T') + '-03:00'
    : raw;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(
      iso,
    );
  if (!match) return undefined;
  const [y, m, d, h, min, s] = match.slice(1, 7).map(Number);
  if (y < 2000 || h > 23 || min > 59 || s > 59) return undefined;
  const check = new Date(Date.UTC(y, m - 1, d, h, min, s));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  )
    return undefined;
  if (match[7] !== 'Z') {
    const [oh, om] = match[7].slice(1).split(':').map(Number);
    if (oh > 14 || om > 59 || (oh === 14 && om !== 0)) return undefined;
  }
  const value = Date.parse(iso);
  return Number.isSafeInteger(value) ? value : undefined;
}
