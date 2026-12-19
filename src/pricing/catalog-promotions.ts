import {
  getComplementDiscountPercentage,
  getComplementPresentation,
  getMateComboComponent,
  MATE_COMBO_DISCOUNTS,
  MATE_COMBO_SKUS,
} from './discounts';

export interface CatalogPromotionTier {
  minimumQuantity: number;
  maximumQuantity: number | null;
  percentage: number;
}

/** Informacion para mostrar promociones de complementos; la cotizacion decide el total. */
export interface CatalogPromotion {
  id: string;
  kind: 'INDIVIDUAL' | 'QUANTITY' | 'COMBO';
  paymentMethod: 'transfer';
  stackable: false;
  selection: 'BEST_TOTAL';
  quantityUnit: 'units' | 'pairs';
  /** Igual clave suma colores y renglones repetidos de todo el carrito. */
  quantityGroup: string;
  tiers: CatalogPromotionTier[];
  components?: {
    role: 'mate' | 'bombilla';
    quantity: number;
    /** Alternativas: cualquier SKU del componente sirve para formar un par. */
    skus: string[];
  }[];
}

export function getComplementCatalogPromotions(item: {
  id: string;
  grupo?: string | null;
  idPadre?: string | null;
}): CatalogPromotion[] {
  const promotions: CatalogPromotion[] = [];
  const presentation = getComplementPresentation(item);
  const percentage = getComplementDiscountPercentage(item, 10);
  if (presentation && percentage > 0) {
    const base = getComplementDiscountPercentage(item, 1);
    const minimumQuantity = base > 0 ? 1 : 10;
    promotions.push({
      id: `complement:${presentation}`,
      kind: minimumQuantity === 1 ? 'INDIVIDUAL' : 'QUANTITY',
      paymentMethod: 'transfer',
      stackable: false,
      selection: 'BEST_TOTAL',
      quantityUnit: 'units',
      quantityGroup: presentation,
      tiers: [{ minimumQuantity, maximumQuantity: null, percentage }],
    });
  }
  if (getMateComboComponent(item)) {
    promotions.push({
      id: 'combo:mate-bombilla',
      kind: 'COMBO',
      paymentMethod: 'transfer',
      stackable: false,
      selection: 'BEST_TOTAL',
      quantityUnit: 'pairs',
      quantityGroup: 'combo:mate-bombilla',
      tiers: [
        {
          minimumQuantity: 1,
          maximumQuantity: 9,
          percentage: MATE_COMBO_DISCOUNTS.small,
        },
        {
          minimumQuantity: 10,
          maximumQuantity: null,
          percentage: MATE_COMBO_DISCOUNTS.bulk,
        },
      ],
      components: (['mate', 'bombilla'] as const).map((role) => ({
        role,
        quantity: 1,
        skus: [...MATE_COMBO_SKUS[role]],
      })),
    });
  }
  return promotions;
}
