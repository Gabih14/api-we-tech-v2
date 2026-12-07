import { FactoryProvider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NgErpOperations } from './ng-erp-operations';
import { NgErpAdapter } from './ng-erp.adapter';
import { validateErpConfig } from './erp.config';

export const erpProvider: FactoryProvider<NgErpOperations> = {
  provide: NgErpOperations,
  inject: [ConfigService, NgErpAdapter],
  useFactory: (config: ConfigService, ng: NgErpAdapter): NgErpOperations => {
    // Also protect consumers that compose ErpModule without AppModule.
    validateErpConfig({ WG_API_ACTIVA: config.get('WG_API_ACTIVA') });
    return ng;
  },
};
