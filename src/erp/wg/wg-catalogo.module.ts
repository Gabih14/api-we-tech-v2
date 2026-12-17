import { Module } from '@nestjs/common';
import { ErpModule } from '../erp.module';
import { WgCatalogoService } from './wg-catalogo.service';
@Module({
  imports: [ErpModule],
  providers: [WgCatalogoService],
  exports: [WgCatalogoService],
})
export class WgCatalogoModule {}
