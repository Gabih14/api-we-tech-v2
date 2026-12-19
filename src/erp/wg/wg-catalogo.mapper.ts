import { getComplementCatalogPromotions } from '../../pricing/catalog-promotions';
import type {
  CatalogoProducto,
  CatalogoVariante,
} from '../../stk-item/stk-item.service';
import {
  FILAMENT_CATEGORIES,
  getComplementDiscountPercentage,
} from '../../pricing/discounts';
import { objetoWg } from './wg-api-error';

export type ListaCatalogoWg = 'MINORISTA' | 'MAYORISTA';
export interface PrecioCatalogoWg {
  precio: string;
  moneda: string;
  fiscal?: Record<string, CampoWg>;
}
export type CampoWg = {
  estado: 'ausente' | 'nulo' | 'invalido' | 'valido';
  valor?: string | number | boolean | { id: string; nombre: string };
};
export interface ItemCatalogoWg {
  id: string;
  padre: string | null;
  descripcion: string | null;
  visible: boolean;
  esPadre: boolean;
  discontinuado: boolean;
  disponibleWeb: number;
  disponibleWebOriginal: string | number;
  precios: Record<string, PrecioCatalogoWg>;
  campos: Record<string, CampoWg>;
}

function invalido(): never {
  throw new Error('Contrato de catalogo WG invalido');
}

// Escala comun de cuatro decimales. Ningun importe se convierte a number.
function unidades(precio: string): bigint {
  const [entero, decimal = ''] = precio.split('.');
  return BigInt(entero + decimal.padEnd(4, '0'));
}

export function mapearItemCatalogoWg(valor: unknown): ItemCatalogoWg {
  const item = objetoWg(valor);
  const precios = objetoWg(item?.precios);
  if (
    !item ||
    !precios ||
    typeof item.id !== 'string' ||
    !item.id.trim() ||
    item.id.length > 256 ||
    !(
      item.padre === null ||
      (typeof item.padre === 'string' &&
        item.padre.trim() === item.padre &&
        item.padre.length > 0 &&
        item.padre.length <= 256)
    ) ||
    typeof item.visible !== 'boolean' ||
    typeof item.esPadre !== 'boolean' ||
    typeof item.discontinuado !== 'boolean' ||
    !(item.descripcion == null || typeof item.descripcion === 'string')
  )
    invalido();
  const stock = item.disponibleWeb;
  if (
    !(
      typeof stock === 'number' ||
      (typeof stock === 'string' && /^\d+(?:\.\d{1,6})?$/.test(stock))
    ) ||
    !Number.isFinite(Number(stock)) ||
    Number(stock) < 0 ||
    Number(stock) > Number.MAX_SAFE_INTEGER
  )
    invalido();
  const salida: Record<string, PrecioCatalogoWg> = {};
  for (const lista of ['MINORISTA', 'MINORISTA CON IVA', 'MAYORISTA']) {
    if (!(lista in precios)) continue;
    const precio = objetoWg(precios[lista]);
    if (
      !precio ||
      typeof precio.precio !== 'string' ||
      !/^(?:0|[1-9]\d{0,29})(?:\.\d{1,4})?$/.test(precio.precio) ||
      typeof precio.moneda !== 'string' ||
      !precio.moneda.trim()
    )
      invalido();
    salida[lista] = {
      precio: precio.precio,
      moneda: precio.moneda,
      fiscal: Object.fromEntries(
        ['ivainc', 'alicuota', 'vigencia'].map((key) => [
          key,
          observar(precio, key),
        ]),
      ),
    };
  }
  return {
    id: item.id,
    padre: item.padre as string | null,
    descripcion: typeof item.descripcion === 'string' ? item.descripcion : null,
    visible: item.visible,
    esPadre: item.esPadre,
    discontinuado: item.discontinuado,
    disponibleWeb: Number(stock),
    disponibleWebOriginal: stock,
    precios: salida,
    campos: Object.fromEntries(
      [
        'grupo',
        'subgrupo',
        'familia',
        'rubro',
        'grupoWeb',
        'grupoWebHeredado',
        'unidad',
        'barcode',
        'factorCaja',
        'usaSeries',
        'fotos',
        'modificado',
      ].map((key) => [key, observar(item, key)]),
    ),
  };
}

function minimo(precios: Array<string | null | undefined>): string | null {
  return precios.reduce<string | null>(
    (min, precio) =>
      precio != null && (min === null || unidades(precio) < unidades(min))
        ? precio
        : min,
    null,
  );
}

export function calcularPrecioPromocionalWg(
  precio: string,
  porcentaje: number,
): string {
  const factor = BigInt(10000 - Math.round(porcentaje * 100));
  const centavos = (unidades(precio) * factor + 500000n) / 1000000n;
  return `${centavos / 100n}.${String(centavos % 100n).padStart(2, '0')}`;
}

/** Conserva la estructura/atributos NG; nunca conserva su precio o stock. */
export function proyectarCatalogoWg(
  productos: CatalogoProducto[],
  minoristas: ReadonlyMap<string, ItemCatalogoWg>,
  mayoristas: ReadonlyMap<string, ItemCatalogoWg> | undefined,
  monedaLocal: string,
): CatalogoProducto[] {
  return productos.map((producto) => {
    const variantes = producto.variantes.map(
      (
        variante,
      ): CatalogoVariante & {
        idPadre: string | null;
        preciosWg: Record<string, PrecioCatalogoWg>;
      } => {
        const item = minoristas.get(variante.id);
        const mayorista = mayoristas?.get(variante.id);
        const precioLocal = (precio?: PrecioCatalogoWg) =>
          precio?.moneda === monedaLocal ? precio.precio : null;
        const precio = precioLocal(item?.precios.MINORISTA);
        const publicable =
          variante.visible &&
          !!item &&
          item.visible &&
          !item.esPadre &&
          !item.discontinuado &&
          precio !== null &&
          unidades(precio) > 0n;
        const filamento = (FILAMENT_CATEGORIES as readonly string[]).includes(
          producto.grupo ?? '',
        );
        const descuentoBase = filamento
          ? 15
          : getComplementDiscountPercentage(
              {
                id: variante.id,
                idPadre: item?.padre,
                grupo: producto.grupo,
              },
              1,
            );
        // Se quitan tambien importes mayoristas NG si la respuesta local los contenia.
        const { wholesalePrice: _precioNg, ...metadatos } = variante;
        return {
          ...metadatos,
          idPadre: item?.padre ?? null,
          promotions: getComplementCatalogPromotions({
            id: variante.id,
            idPadre: item?.padre,
            grupo: producto.grupo,
          }),
          descripcion: item?.descripcion ?? variante.descripcion,
          visible: variante.visible && publicable,
          precioVtaCotizadoMin: publicable ? precio : null,
          invoicePrice: publicable
            ? (precioLocal(item?.precios['MINORISTA CON IVA']) ?? precio)
            : null,
          promotionalPrice:
            publicable && descuentoBase > 0
              ? calcularPrecioPromocionalWg(precio!, descuentoBase)
              : null,
          ...(mayoristas
            ? {
                wholesalePrice:
                  publicable && filamento
                    ? precioLocal(mayorista?.precios.MAYORISTA)
                    : null,
              }
            : {}),
          stock: publicable ? item!.disponibleWeb : 0,
          preciosWg: {
            ...(item?.precios.MINORISTA
              ? { MINORISTA: { ...item.precios.MINORISTA } }
              : {}),
            ...(mayorista?.precios.MAYORISTA
              ? { MAYORISTA: { ...mayorista.precios.MAYORISTA } }
              : {}),
          },
        };
      },
    );
    const { wholesalePriceFrom: _precioNg, ...metadatos } = producto;
    return {
      ...metadatos,
      variantes,
      precioDesde: minimo(variantes.map((v) => v.precioVtaCotizadoMin)),
      ...(mayoristas
        ? { wholesalePriceFrom: minimo(variantes.map((v) => v.wholesalePrice)) }
        : {}),
    };
  });
}

/** Observacion acotada de campos documentados: tipos no observados no se inventan. */
export function observar(obj: Record<string, unknown>, key: string): CampoWg {
  if (!Object.prototype.hasOwnProperty.call(obj, key))
    return { estado: 'ausente' };
  const value = obj[key];
  if (value === null) return { estado: 'nulo' };
  if (key === 'grupoWeb') {
    const ref = objetoWg(value);
    return ref &&
      typeof ref.id === 'string' &&
      typeof ref.nombre === 'string' &&
      ref.id.length <= 256 &&
      ref.nombre.length <= 256
      ? { estado: 'valido', valor: { id: ref.id, nombre: ref.nombre } }
      : { estado: 'invalido' };
  }
  if (key === 'fotos')
    return typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= 0
      ? { estado: 'valido', valor: value }
      : { estado: 'invalido' };
  if (key === 'factorCaja' && typeof value === 'number')
    return Number.isSafeInteger(value) && value > 0
      ? { estado: 'valido', valor: value }
      : { estado: 'invalido' };
  if (key === 'ivainc' || key === 'grupoWebHeredado' || key === 'usaSeries')
    return typeof value === 'boolean'
      ? { estado: 'valido', valor: value }
      : { estado: 'invalido' };
  return typeof value === 'string' && value.length <= 256
    ? { estado: 'valido', valor: value }
    : { estado: 'invalido' };
}
