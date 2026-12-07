import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ErpModule } from '../erp.module';
import { ErpOutbox } from './erp-outbox.entity';
import { ErpOutboxService } from './erp-outbox.service';
import { ErpOutboxWorker } from './erp-outbox.worker';

@Module({
  imports: [
    ConfigModule,
    ErpModule,
    TypeOrmModule.forFeature([ErpOutbox], 'back'),
  ],
  providers: [ErpOutboxService, ErpOutboxWorker],
  exports: [ErpOutboxService],
})
export class ErpOutboxModule {}
