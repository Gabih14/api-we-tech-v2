import { ColorsModule } from '../colors/colors.module';
import { ColorsController } from '../colors/colors.controller';
import { WgCatalogoService } from './wg/wg-catalogo.service';
import { TiendaModule } from '../tienda/tienda.module';
jest.mock('uuid', () => ({ v4: () => 'pedido-test' }));

import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { AdaptadorERP } from './adaptador-erp';
import { NgErpAdapter } from './ng-erp.adapter';
import { ErpResolver } from './erp-resolver.service';
import { WgErpAdapter } from './wg/wg-erp.adapter';
import { StkItemModule } from '../stk-item/stk-item.module';
import { StkItemService } from '../stk-item/stk-item.service';
import { StkItemController } from '../stk-item/stk-item.controller';
import { StkExistenciaModule } from '../stk-existencia/stk-existencia.module';
import { StkExistenciaController } from '../stk-existencia/stk-existencia.controller';
import { PedidoModule } from '../pedido/pedido.module';
import { PedidoService } from '../pedido/pedido.service';
import { PedidoExpirationService } from '../pedido/pedido-expiration.service';
import { SeoModule } from '../seo/seo.module';
import { ClerkService } from '../auth/clerk.service';
import { MailerService } from '../mailer/mailer.service';

const dataSource = {
  options: { type: 'mysql' },
  entityMetadatas: [],
  getRepository: jest.fn(() => ({})),
};

@Global()
@Module({
  providers: [
    { provide: getDataSourceToken(), useValue: dataSource },
    { provide: getDataSourceToken('back'), useValue: dataSource },
  ],
  exports: [getDataSourceToken(), getDataSourceToken('back')],
})
class MockDatabaseModule {}

describe('Grafo Nest ERP (sin conexiones ni scheduler)', () => {
  it('resuelve modulos reales sin ciclos y conserva la instancia NG compartida', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        MockDatabaseModule, TiendaModule,
        PedidoModule,
        StkItemModule,
        StkExistenciaModule,
        SeoModule,
        ColorsModule,
      ],
    })
      .overrideProvider(ClerkService)
      .useValue({})
      .overrideProvider(MailerService)
      .useValue({})
      .compile();
    try {
      expect(module.get(ColorsController)).toBeDefined();
      expect((module.get(StkItemController) as any).catalogo).toBe(module.get(WgCatalogoService));
      const erp = module.get(AdaptadorERP);
      expect(erp).toBeInstanceOf(NgErpAdapter);
      expect(module.get(ErpResolver).resolver('NG')).toBe(erp);
      expect(module.get(WgErpAdapter)).toBeInstanceOf(WgErpAdapter);
      expect(() => module.get(ErpResolver).resolver('WG')).toThrow(
        'Camino ERP no disponible',
      );
      expect(module.get(PedidoService)).toBeDefined();
      expect(module.get(PedidoExpirationService)).toBeDefined();
      expect(module.get(StkExistenciaController)).toBeDefined();
      const items = module.get(StkItemService);
      const response = [{ stock: 7, id: 'SKU' }];
      const spy = jest
        .spyOn(items, 'getCatalogo')
        .mockResolvedValue(response as any);
      expect(await module.get(StkItemController).getCatalogo()).toBe(response);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    } finally {
      await module.close();
    }
  });
});
