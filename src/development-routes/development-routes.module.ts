import { Module } from '@nestjs/common';
import { ConditionalModule } from '@nestjs/config';
import { PedidoModule } from '../pedido/pedido.module';
import { StkItemModule } from '../stk-item/stk-item.module';
import { NaveWebhookTestController } from './nave-webhook-test.controller';
import { StkItemWriteController } from './stk-item-write.controller';

@Module({
  imports: [PedidoModule, StkItemModule],
  controllers: [NaveWebhookTestController, StkItemWriteController],
})
export class DevelopmentRoutesModule {
  static register() {
    return ConditionalModule.registerWhen(
      DevelopmentRoutesModule,
      ({ APP_ENV }) => APP_ENV === 'development' || APP_ENV === 'staging',
    );
  }
}
