import { getComplementCatalogPromotions } from './catalog-promotions';
import {
  COMPLEMENT_CATEGORY,
  getComplementDiscountPercentage,
} from './discounts';

const item = (id: string, idPadre?: string) => ({
  id,
  idPadre,
  grupo: COMPLEMENT_CATEGORY,
});

describe('promociones publicas de complementos', () => {
  it.each([
    ['MATE-ALUM-140', 9.1],
    ['VASO-ALUM-600ML', 9.1],
    ['VASO-ALUM-1L', 5.4],
    ['VASO-ALUM-500ML', 7.4],
    ['INS-MATE-BLAN', 14.3],
    ['INS-MATE-NEGR', 14.3],
    ['INS-TAZA-NEGR', 12.5],
    ['INS-VASO-MILK', 20],
  ])('publica el tramo real de %s sin descuento de 1 a 9', (id, percentage) => {
    const [promotion] = getComplementCatalogPromotions(item(id));
    expect(promotion).toMatchObject({
      kind: 'QUANTITY',
      paymentMethod: 'transfer',
      stackable: false,
      selection: 'BEST_TOTAL',
      quantityUnit: 'units',
      tiers: [{ minimumQuantity: 10, maximumQuantity: null, percentage }],
    });
    for (const quantity of [1, 9, 10, 50]) {
      const tier = promotion.tiers.find(
        (t) =>
          quantity >= t.minimumQuantity &&
          (t.maximumQuantity === null || quantity <= t.maximumQuantity),
      );
      expect(tier?.percentage ?? 0).toBe(
        getComplementDiscountPercentage(item(id), quantity),
      );
    }
  });

  it('suma colores por presentacion y separa las capacidades de vasos', () => {
    const group = (id: string, parent?: string) =>
      getComplementCatalogPromotions(item(id, parent))[0].quantityGroup;
    expect(group('INS-MATE-BLAN')).toBe(group('INS-MATE-NEGR'));
    expect(group('INS-TAZA-BLAN', 'INS-TAZA-GENE')).toBe(
      group('INS-TAZA-NEGR'),
    );
    expect(group('VASO-ALUM-500ML', 'VASO-ALUM-GENE')).not.toBe(
      group('VASO-ALUM-600ML', 'VASO-ALUM-GENE'),
    );
  });

  it.each(['BLANCO', 'NEGRO', 'AZUL', 'NUEVO'])(
    'publica el descuento fijo del lapiz %s',
    (color) => {
      expect(
        getComplementCatalogPromotions(item(`HB-LAPIZ3D-${color}`)),
      ).toEqual([
        expect.objectContaining({
          kind: 'INDIVIDUAL',
          paymentMethod: 'transfer',
          quantityUnit: 'units',
          tiers: [
            { minimumQuantity: 1, maximumQuantity: null, percentage: 6.38 },
          ],
        }),
      ]);
    },
  );

  it.each(['INS-MATE-BLAN', 'INS-MATE-NEGR', 'INS-BOMB-NEGR'])(
    'describe el mismo combo desde su componente %s',
    (id) => {
      const combo = getComplementCatalogPromotions(item(id)).find(
        (p) => p.kind === 'COMBO',
      );
      expect(combo).toEqual({
        id: 'combo:mate-bombilla',
        kind: 'COMBO',
        paymentMethod: 'transfer',
        stackable: false,
        selection: 'BEST_TOTAL',
        quantityUnit: 'pairs',
        quantityGroup: 'combo:mate-bombilla',
        tiers: [
          { minimumQuantity: 1, maximumQuantity: 9, percentage: 11.7 },
          { minimumQuantity: 10, maximumQuantity: null, percentage: 23.5 },
        ],
        components: [
          {
            role: 'mate',
            quantity: 1,
            skus: ['INS-MATE-BLAN', 'INS-MATE-NEGR'],
          },
          { role: 'bombilla', quantity: 1, skus: ['INS-BOMB-NEGR'] },
        ],
      });
    },
  );

  it('no extiende las promociones fuera de su alcance ni inventa combos', () => {
    for (const id of ['ADH-CIANO-M100', 'HB-LAPIZ3DX-BLANCO']) {
      expect(getComplementCatalogPromotions(item(id))).toEqual([]);
    }
    expect(
      getComplementCatalogPromotions({ id: 'INS-MATE-BLAN', grupo: 'OTROS' }),
    ).toEqual([]);
    expect(
      getComplementCatalogPromotions(item('INS-VASO-MILK')).map((p) => p.kind),
    ).toEqual(['QUANTITY']);
  });

  it('devuelve datos independientes para que un consumidor no modifique la regla', () => {
    const first = getComplementCatalogPromotions(item('INS-MATE-BLAN'));
    first[0].tiers[0].percentage = 99;
    first[1].components![0].skus.push('OTRO');
    const second = getComplementCatalogPromotions(item('INS-MATE-BLAN'));
    expect(second[0].tiers[0].percentage).toBe(14.3);
    expect(second[1].components![0].skus).toEqual([
      'INS-MATE-BLAN',
      'INS-MATE-NEGR',
    ]);
  });
});
