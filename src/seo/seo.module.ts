import { Module } from '@nestjs/common';
import { ErpModule } from '../erp/erp.module';
import { SeoController } from './seo.controller';
import { SeoService } from './seo.service';

@Module({
  imports: [ErpModule],
  controllers: [SeoController],
  providers: [SeoService],
})
export class SeoModule {}
