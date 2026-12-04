import { FactoryProvider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdaptadorERP } from './adaptador-erp';
import { NgErpAdapter } from './ng-erp.adapter';
import { validateErpConfig } from './erp.config';

export const erpProvider: FactoryProvider<AdaptadorERP> = {
  provide: AdaptadorERP,
  inject: [ConfigService, NgErpAdapter],
  useFactory: (config: ConfigService, ng: NgErpAdapter): AdaptadorERP => {
    // Also protect consumers that compose ErpModule without AppModule.
    validateErpConfig({ WG_API_ACTIVA: config.get('WG_API_ACTIVA') });
    return ng;
  },
};
