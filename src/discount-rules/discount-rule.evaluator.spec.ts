import {
  evaluateDiscountRules,
  selectorMatches,
} from './discount-rule.evaluator';
import type { DiscountRule } from './entities/discount-rule.entity';
import { getComplementDiscountPercentage } from '../pricing/discounts';
import type {
  DiscountProductInput,
  DiscountSelector,
} from './discount-rule.types';

const product = (
  overrides: Partial<DiscountProductInput> = {},
): DiscountProductInput => ({
  key: 'one',
  sku: 'SKU-1',
  parentSku: null,
  category: 'FILAMENTO 3D',
  attributes: { Marca: 'Grilon3', Material: 'PLA' },
  netWeightGrams: 1000,
  quantity: 1,
  unitPrice: 1000,
  couponPercentage: 0,
  legacyParts: [],
  ...overrides,
});

const rule = (
  id: number,
  kind: DiscountRule['kind'],
  selector: DiscountSelector | null,
  tiers: Array<{
    minimumQuantity: number;
    maximumQuantity?: number | null;
    onlinePercentage?: number | null;
    transferPercentage?: number | null;
  }>,
  components: DiscountRule['components'] = [],
): DiscountRule =>
  ({
    id,
    kind,
    selector,
    enabled: true,
    tiers: tiers.map((tier, index) => ({
      id: index + 1,
      ruleId: id,
      rule: undefined as never,
      maximumQuantity: null,
      onlinePercentage: null,
      transferPercentage: null,
      ...tier,
    })),
    components,
  }) as unknown as DiscountRule;

describe('configurable discount evaluator', () => {
  const penRule = rule(
    13,
    'INDIVIDUAL',
    {
      category: 'COMPLEMENTOS PARA IMPRESION 3D',
      anyOf: [{ skuPrefixes: ['HB-LAPIZ3D-'] }],
    },
    [{ minimumQuantity: 1, transferPercentage: 6.38 }],
  );

  it.each(['BLANCO', 'NEGRO', 'AZUL', 'COLOR-NUEVO'])(
    'matches the legacy pen discount for %s at any quantity and payment method',
    (color) => {
      const sku = `HB-LAPIZ3D-${color}`;
      const category = 'COMPLEMENTOS PARA IMPRESION 3D';
      for (const quantity of [1, 9, 10, 50]) {
        for (const payment of ['transfer', 'online'] as const) {
          const expected =
            payment === 'transfer'
              ? getComplementDiscountPercentage(
                  { id: sku, grupo: category },
                  quantity,
                )
              : 0;
          const result = evaluateDiscountRules(
            [
              product({
                sku,
                category,
                quantity,
                unitPrice: 34090,
                attributes: {},
                netWeightGrams: null,
              }),
            ],
            [penRule],
            payment,
            'cents',
          );
          expect(result.lines[0].percentage).toBe(expected);
          expect(result.subtotal).toBe(
            Math.round(34090 * quantity * (1 - expected / 100) * 100) / 100,
          );
        }
      }
    },
  );

  it.each([
    ['HB-LAPIZ3DX-BLANCO', 'COMPLEMENTOS PARA IMPRESION 3D'],
    ['REP-KIT-LAPIZ3D', 'COMPLEMENTOS PARA IMPRESION 3D'],
    ['HB-LAPIZ3D-BLANCO', 'OTROS'],
    ['hb-lapiz3d-blanco', 'COMPLEMENTOS PARA IMPRESION 3D'],
  ])('does not extend the legacy scope to %s (%s)', (sku, category) => {
    expect(
      evaluateDiscountRules([product({ sku, category })], [penRule], 'transfer')
        .lines[0].percentage,
    ).toBe(0);
  });

  it('keeps the best coupon and combines prefix selectors with other restrictions', () => {
    const pen = product({
      sku: 'HB-LAPIZ3D-BLANCO',
      category: 'COMPLEMENTOS PARA IMPRESION 3D',
      couponPercentage: 15,
    });
    expect(
      evaluateDiscountRules([pen], [penRule], 'transfer').lines[0],
    ).toMatchObject({ percentage: 15, origin: 'coupon' });
    expect(
      selectorMatches(
        {
          anyOf: [{ skuPrefixes: ['HB-LAPIZ3D-'], skus: ['HB-LAPIZ3D-NEGRO'] }],
        },
        pen,
      ),
    ).toBe(false);
    expect(selectorMatches({ anyOf: [{ skuPrefixes: [''] }] }, pen)).toBe(
      false,
    );
  });

  it('matches category plus an exact attribute pair and net weight', () => {
    const selector = {
      category: 'filamento 3d',
      anyOf: [
        {
          attributes: { marca: ' grilon3 ', material: 'pla' },
          netWeightGrams: 1000,
        },
      ],
    };
    expect(selectorMatches(selector, product())).toBe(true);
    expect(
      selectorMatches(
        selector,
        product({ attributes: { Marca: 'Grilon3', Material: 'ABS' } }),
      ),
    ).toBe(false);
  });

  it('aggregates matching category quantities and keeps the greatest percentage', () => {
    const selector = {
      category: 'FILAMENTO 3D',
      anyOf: [
        {
          attributes: { Marca: 'Grilon3', Material: 'PLA' },
          netWeightGrams: 1000,
        },
      ],
    };
    const result = evaluateDiscountRules(
      [
        product({ key: 'a', sku: 'A', quantity: 3, couponPercentage: 16 }),
        product({ key: 'b', sku: 'B', quantity: 2 }),
      ],
      [
        rule(1, 'CATEGORY', { category: 'FILAMENTO 3D' }, [
          { minimumQuantity: 1, transferPercentage: 15 },
        ]),
        rule(2, 'CATEGORY_QUANTITY', selector, [
          { minimumQuantity: 1, maximumQuantity: 4, transferPercentage: 15 },
          { minimumQuantity: 5, transferPercentage: 17 },
        ]),
      ],
      'transfer',
    );
    expect(result.lines.map(({ percentage }) => percentage)).toEqual([17, 17]);
    expect(result.subtotal).toBe(4150);
  });

  it('supports different percentages and disabled media', () => {
    const configured = rule(
      1,
      'INDIVIDUAL',
      {
        anyOf: [{ skus: ['SKU-1'] }],
      },
      [{ minimumQuantity: 1, onlinePercentage: 5, transferPercentage: 20 }],
    );
    expect(
      evaluateDiscountRules([product()], [configured], 'online').lines[0]
        .percentage,
    ).toBe(5);
    expect(
      evaluateDiscountRules([product()], [configured], 'transfer').lines[0]
        .percentage,
    ).toBe(20);
  });

  it('applies a beneficial combo and leaves surplus units at their normal rate', () => {
    const combo = rule(
      10,
      'COMBO',
      null,
      [
        { minimumQuantity: 1, maximumQuantity: 9, transferPercentage: 25 },
        { minimumQuantity: 10, transferPercentage: 35 },
      ],
      [
        {
          id: 1,
          ruleId: 10,
          rule: undefined as never,
          name: 'mate',
          selector: { anyOf: [{ skus: ['MATE'] }] },
          requiredQuantity: 1,
        },
        {
          id: 2,
          ruleId: 10,
          rule: undefined as never,
          name: 'bombilla',
          selector: { anyOf: [{ skus: ['BOMBILLA'] }] },
          requiredQuantity: 1,
        },
      ],
    );
    const base = rule(1, 'CATEGORY', { category: 'COMPLEMENTOS' }, [
      { minimumQuantity: 1, transferPercentage: 15 },
    ]);
    const result = evaluateDiscountRules(
      [
        product({
          key: 'm',
          sku: 'MATE',
          category: 'COMPLEMENTOS',
          quantity: 2,
        }),
        product({
          key: 'b',
          sku: 'BOMBILLA',
          category: 'COMPLEMENTOS',
          quantity: 1,
        }),
      ],
      [base, combo],
      'transfer',
    );
    expect(
      result.lines.map(({ sku, quantity, percentage }) => [
        sku,
        quantity,
        percentage,
      ]),
    ).toEqual([
      ['MATE', 1, 25],
      ['MATE', 1, 15],
      ['BOMBILLA', 1, 25],
    ]);
  });
});
