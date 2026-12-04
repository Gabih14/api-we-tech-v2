import { Module } from '@nestjs/common';
import { StkExistenciaDataModule } from './stk-existencia-data.module';
import { StkExistenciaController } from './stk-existencia.controller';
import { ErpModule } from '../erp/erp.module';

@Module({
  imports: [StkExistenciaDataModule, ErpModule],
  controllers: [StkExistenciaController],
  exports: [StkExistenciaDataModule],
})
export class StkExistenciaModule {}
