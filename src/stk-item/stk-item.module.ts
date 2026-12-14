import { Module } from '@nestjs/common';
import { StkItemDataModule } from './stk-item-data.module';
import { StkItemController } from './stk-item.controller';
import { ErpModule } from '../erp/erp.module';
import { AuthModule } from '../auth/auth.module';
import { EcommerceUsuariosModule } from '../ecommerce-usuarios/ecommerce-usuarios.module';
import { WgCatalogoService } from '../erp/wg/wg-catalogo.service';

@Module({
  imports: [StkItemDataModule, ErpModule, AuthModule, EcommerceUsuariosModule],
  controllers: [StkItemController],
  providers: [WgCatalogoService],
  exports: [StkItemDataModule],
})
export class StkItemModule {}
