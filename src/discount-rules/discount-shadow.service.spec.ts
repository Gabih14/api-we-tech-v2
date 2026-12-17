import { DiscountShadowService } from './discount-shadow.service';

describe('DiscountShadowService', () => {
  const input = {
    source: 'PEDIDO' as const,
    paymentMethod: 'transfer' as const,
    products: [
      {
        key: 'one',
        sku: 'SKU',
        category: 'FILAMENTO 3D',
        quantity: 1,
        unitPrice: 100,
        legacyParts: [{ quantity: 1, percentage: 15, subtotal: 85 }],
      },
    ],
  };

  it('persists a MATCH without exposing customer data', async () => {
    const configuration = {
      findOneBy: jest.fn().mockResolvedValue({ publishedRuleSetId: 7 }),
    };
    const rules = {
      find: jest.fn().mockResolvedValue([
        {
          id: 1,
          ruleSetId: 7,
          enabled: true,
          kind: 'CATEGORY',
          selector: { category: 'FILAMENTO 3D' },
          tiers: [
            {
              minimumQuantity: 1,
              maximumQuantity: null,
              onlinePercentage: null,
              transferPercentage: 15,
            },
          ],
          components: [],
        },
      ]),
    };
    const evaluations = {
      create: jest.fn((value: unknown) => value),
      save: jest.fn().mockResolvedValue(undefined),
    };
    const service = new DiscountShadowService(
      configuration as never,
      rules as never,
      evaluations as never,
    );
    await service.compare(input);
    expect(evaluations.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'MATCH',
        ruleSetId: 7,
        legacySubtotal: 85,
      }),
    );
  });

  it('never rejects the checkout when database access fails', async () => {
    const service = new DiscountShadowService(
      {
        findOneBy: jest.fn().mockRejectedValue(new Error('table missing')),
      } as never,
      {} as never,
      {
        create: jest.fn((value: unknown) => value),
        save: jest.fn().mockRejectedValue(new Error('table missing')),
      } as never,
    );
    await expect(service.compare(input)).resolves.toBeUndefined();
  });

  it.each(['PEDIDO', 'WG_QUOTE'] as const)(
    'persists a MATCH for the 6.38%% pen discount in %s',
    async (source) => {
      const evaluations = {
        create: jest.fn((value: unknown) => value),
        save: jest.fn().mockResolvedValue(undefined),
      };
      const service = new DiscountShadowService(
        {
          findOneBy: jest.fn().mockResolvedValue({ publishedRuleSetId: 8 }),
        } as never,
        {
          find: jest.fn().mockResolvedValue([
            {
              id: 13,
              enabled: true,
              kind: 'INDIVIDUAL',
              selector: {
                category: 'COMPLEMENTOS PARA IMPRESION 3D',
                anyOf: [{ skuPrefixes: ['HB-LAPIZ3D-'] }],
              },
              tiers: [
                {
                  minimumQuantity: 1,
                  maximumQuantity: null,
                  onlinePercentage: null,
                  transferPercentage: 6.38,
                },
              ],
              components: [],
            },
          ]),
        } as never,
        evaluations as never,
      );
      const subtotal = source === 'WG_QUOTE' ? 31915.06 : 31915;
      await service.compare({
        source,
        paymentMethod: 'transfer',
        rounding: source === 'WG_QUOTE' ? 'cents' : 'integer',
        products: [
          {
            key: 'pen',
            sku: 'HB-LAPIZ3D-BLANCO',
            category: 'COMPLEMENTOS PARA IMPRESION 3D',
            quantity: 1,
            unitPrice: 34090,
            legacyParts: [{ quantity: 1, percentage: 6.38, subtotal }],
          },
        ],
      });
      expect(evaluations.save).toHaveBeenCalledWith(
        expect.objectContaining({
          source,
          status: 'MATCH',
          ruleSetId: 8,
          differenceAmount: 0,
          legacySubtotal: subtotal,
          shadowSubtotal: subtotal,
        }),
      );
    },
  );
});
