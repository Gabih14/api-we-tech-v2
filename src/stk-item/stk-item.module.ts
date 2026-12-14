import { WgCatalogoModule } from '../erp/wg/wg-catalogo.module';
import { Module } from '@nestjs/common';
import { StkItemDataModule } from './stk-item-data.module';
import { StkItemController } from './stk-item.controller';
import { ErpModule } from '../erp/erp.module';
import { AuthModule } from '../auth/auth.module';
import { EcommerceUsuariosModule } from '../ecommerce-usuarios/ecommerce-usuarios.module';

@Module({
  imports: [StkItemDataModule, WgCatalogoModule, ErpModule, AuthModule, EcommerceUsuariosModule],
  controllers: [StkItemController],
  exports: [StkItemDataModule],
})
export class StkItemModule {}
