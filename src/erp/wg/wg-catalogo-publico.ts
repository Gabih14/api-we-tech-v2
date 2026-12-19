import { getComplementCatalogPromotions } from '../../pricing/catalog-promotions';
import type {
  CatalogoProducto,
  CatalogoVariante,
} from '../../stk-item/stk-item.service';
import {
  calcularPrecioPromocionalWg,
  type ItemCatalogoWg,
  type PrecioCatalogoWg,
} from './wg-catalogo.mapper';
import type { AtributoFiltros } from '../../stk-item/stk-item.service';
import {
  BASE_FILAMENT_DISCOUNT,
  FILAMENT_CATEGORIES,
  getComplementDiscountPercentage,
} from '../../pricing/discounts';

export interface WgCatalogoVariante extends CatalogoVariante {
  idPadre: string | null;
  comercialWg: ItemCatalogoWg;
  disponibilidadConfirmada: boolean;
}
export interface WgCatalogoProducto extends CatalogoProducto {
  fuente: 'WG';
  lecturaWg: {
    observadoEn: string;
    venceEn: string;
    compraHabilitada: false;
    pendientes: string[];
  };
  variantes: WgCatalogoVariante[];
}
const texto = (item: ItemCatalogoWg, key: string): string | null => {
  const field = item.campos[key];
  return field?.estado === 'valido' && typeof field.valor === 'string'
    ? field.valor
    : null;
};
const entero = (p: string) => {
  const [e, d = ''] = p.split('.');
  return BigInt(e + d.padEnd(4, '0'));
};
const minimo = (values: (string | null)[]) =>
  values.reduce<string | null>(
    (a, b) => (b !== null && (a === null || entero(b) < entero(a)) ? b : a),
    null,
  );

/** WG es la unica fuente. Los metadatos no documentados quedan pendientes. */
export function catalogoPublicoWg(
  items: ReadonlyMap<string, ItemCatalogoWg>,
  wholesale: ReadonlyMap<string, ItemCatalogoWg> | undefined,
  moneda: string,
  observado: number,
  vence: number,
  filtros: AtributoFiltros = {},
): WgCatalogoProducto[] {
  const groups = new Map<string, WgCatalogoProducto>();
  for (const item of items.values()) {
    // Una relacion incoherente nunca se publica como un SKU operable.
    const parent = item.padre ? items.get(item.padre) : undefined;
    if (
      item.padre &&
      (!parent || !parent.esPadre || parent.id === item.id || parent.padre)
    )
      throw new Error('Relacion WG no confirmada');
    if (item.esPadre || !item.visible || item.discontinuado) continue;
    const price = (p: PrecioCatalogoWg | undefined): string | null =>
      p?.moneda === moneda ? p.precio : null;
    const retail = price(item.precios.MINORISTA);
    const ref = item.campos.grupoWeb;
    const groupWeb =
      ref?.estado === 'valido' && typeof ref.valor === 'object'
        ? ref.valor.nombre
        : null;
    const grupo = texto(item, 'grupo'),
      subgrupo = texto(item, 'subgrupo');
    const descuentoBase = (FILAMENT_CATEGORIES as readonly string[]).includes(
      grupo?.trim().toUpperCase() ?? '',
    )
      ? BASE_FILAMENT_DISCOUNT * 100
      : getComplementDiscountPercentage(
          { id: item.id, idPadre: item.padre, grupo },
          1,
        );
    // Filtros sin fuente WG confirmada no pueden consultar NG ni devolver coincidencias ficticias.
    if (
      Object.entries(filtros).some(
        ([key, value]) => value && (key !== 'grupoWeb' || value !== groupWeb),
      )
    )
      continue;
    const key =
      'wg:' +
      JSON.stringify([
        item.padre,
        grupo,
        subgrupo,
        texto(item, 'familia'),
        texto(item, 'rubro'),
        groupWeb,
        item.padre ? null : item.id,
      ]);
    let product = groups.get(key);
    if (!product) {
      product = {
        key,
        fuente: 'WG',
        nombre: parent?.descripcion ?? item.descripcion ?? item.id,
        marca: null,
        grupoWeb: groupWeb,
        material: null,
        materialGrupo: null,
        submaterial: null,
        sublinea: null,
        linea: null,
        origen: null,
        grupo,
        subgrupo,
        precioDesde: null,
        atributos: [],
        dimensiones: [],
        variantes: [],
        lecturaWg: {
          observadoEn: new Date(observado).toISOString(),
          venceEn: new Date(vence).toISOString(),
          compraHabilitada: false,
          pendientes: [
            'peso',
            'atributos',
            'colores',
            'imagenes',
            'contratoFiscal',
            'reservaCheckout',
          ],
        },
      };
      groups.set(key, product);
    }
    const wholesaleItem = wholesale?.get(item.id);
    const retailPrices = Object.fromEntries(
      Object.entries(item.precios).filter(([lista]) => lista !== 'MAYORISTA'),
    );
    const commercial = {
      ...item,
      precios: wholesale
        ? {
            ...retailPrices,
            ...(wholesaleItem?.precios.MAYORISTA
              ? { MAYORISTA: wholesaleItem.precios.MAYORISTA }
              : {}),
          }
        : retailPrices,
    };
    product.variantes.push({
      id: item.id,
      idPadre: item.padre,
      promotions: getComplementCatalogPromotions({
        id: item.id,
        idPadre: item.padre,
        grupo,
      }),
      descripcion: item.descripcion,
      observaciones: null,
      fotoUrl: null,
      precioVtaCotizadoMin: retail,
      invoicePrice: price(item.precios['MINORISTA CON IVA']),
      promotionalPrice:
        retail !== null && entero(retail) > 0n && descuentoBase > 0
          ? calcularPrecioPromocionalWg(retail, descuentoBase)
          : null,
      ...(wholesale
        ? { wholesalePrice: price(wholesaleItem?.precios.MAYORISTA) }
        : {}),
      stock: item.disponibleWeb,
      updatedAt: texto(item, 'modificado') ?? '',
      pesoKg: null,
      familia: texto(item, 'familia'),
      visible:
        item.visible &&
        !item.discontinuado &&
        retail !== null &&
        entero(retail) > 0n,
      opciones: {},
      atributos: [],
      comercialWg: commercial,
      disponibilidadConfirmada: true,
    });
  }
  for (const product of groups.values()) {
    product.precioDesde = minimo(
      product.variantes
        .filter((v) => v.visible)
        .map((v) => v.precioVtaCotizadoMin),
    );
    if (wholesale)
      product.wholesalePriceFrom = minimo(
        product.variantes
          .filter((v) => v.visible)
          .map((v) => v.wholesalePrice ?? null),
      );
  }
  return [...groups.values()];
}
