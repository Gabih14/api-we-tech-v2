import { ConfigService } from '@nestjs/config';
import { erpProvider } from './erp.provider';
import { NgErpAdapter } from './ng-erp.adapter';

describe('Provider ERP', () => {
  const ng = {} as NgErpAdapter;
  it.each([undefined, 'false', false])(
    'usa la misma instancia NG con %s',
    (value) => {
      const config = { get: jest.fn(() => value) } as unknown as ConfigService;
      expect(erpProvider.useFactory(config, ng)).toBe(ng);
    },
  );
  it('rechaza WG sin fallback a NG', () => {
    const config = { get: () => 'true' } as unknown as ConfigService;
    expect(() => erpProvider.useFactory(config, ng)).toThrow(
      'no esta implementado',
    );
  });
});
