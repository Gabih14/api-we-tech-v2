import { ServiceUnavailableException } from '@nestjs/common';
import { ErpResolver } from './erp-resolver.service';
import type { NgErpOperations } from './ng-erp-operations';

describe('ErpResolver en E1-2A', () => {
  const ng = {} as NgErpOperations;
  const resolver = new ErpResolver(ng);

  it('asigna NG a altas y resuelve pedidos NG con la misma instancia', () => {
    expect(resolver.caminoPedidoNuevo()).toBe('NG');
    expect(resolver.resolver('NG')).toBe(ng);
  });

  it('rechaza la marca WG aunque NG esté disponible', () => {
    expect(() => resolver.resolver('WG')).toThrow(ServiceUnavailableException);
  });

  it('rechaza pedidos sin marca en vez de elegir NG implícitamente', () => {
    expect(() => resolver.resolver(undefined as never)).toThrow(
      ServiceUnavailableException,
    );
  });
});
