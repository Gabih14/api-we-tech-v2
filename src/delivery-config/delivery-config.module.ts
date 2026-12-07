import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeliveryConfigController } from './delivery-config.controller';
import { DeliveryConfigService } from './delivery-config.service';
import { DeliveryConfig } from './entities/delivery-config.entity';
import { DeliveryConfigDepartamento } from './entities/delivery-config-departamento.entity';
import { StkItem } from '../stk-item/entities/stk-item.entity';
import { LecturasEnvioERP } from '../erp/contracts/lecturas-envio-erp';
import { NgLecturasEnvio } from '../erp/ng-lecturas-envio';

@Module({
  imports: [
    TypeOrmModule.forFeature(
      [DeliveryConfig, DeliveryConfigDepartamento],
      'back',
    ),
    TypeOrmModule.forFeature([StkItem]),
  ],
  controllers: [DeliveryConfigController],
  providers: [
    DeliveryConfigService,
    { provide: LecturasEnvioERP, useClass: NgLecturasEnvio },
  ],
  exports: [DeliveryConfigService],
})
export class DeliveryConfigModule {}
