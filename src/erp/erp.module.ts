import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StkItemDataModule } from '../stk-item/stk-item-data.module';
import { StkExistenciaDataModule } from '../stk-existencia/stk-existencia-data.module';
import { VtaComprobanteModule } from '../vta-comprobante/vta-comprobante.module';
import { VtaClienteModule } from '../vta_cliente/vta_cliente.module';
import { StkItem } from '../stk-item/entities/stk-item.entity';
import { StkAtributoNodo } from '../stk-item/entities/stk-atributo-nodo.entity';
import { AdaptadorERP } from './adaptador-erp';
import { NgErpOperations } from './ng-erp-operations';
import { NgErpAdapter } from './ng-erp.adapter';
import { erpProvider } from './erp.provider';
import { ErpResolver } from './erp-resolver.service';
import { WgApiClient } from './wg/wg-api.client';
import { WgErpAdapter } from './wg/wg-erp.adapter';

@Module({
  imports: [
    ConfigModule,
    StkItemDataModule,
    StkExistenciaDataModule,
    VtaComprobanteModule,
    VtaClienteModule,
    TypeOrmModule.forFeature([StkItem, StkAtributoNodo]),
  ],
  providers: [
    NgErpAdapter,
    erpProvider,
    ErpResolver,
    WgApiClient,
    WgErpAdapter,
    { provide: AdaptadorERP, useExisting: NgErpOperations },
  ],
  exports: [AdaptadorERP, NgErpOperations, ErpResolver, WgErpAdapter, WgApiClient],
})
export class ErpModule {}
