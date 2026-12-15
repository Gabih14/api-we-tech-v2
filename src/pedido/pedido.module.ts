import { ErpModule } from '../erp/erp.module';
import { ErpOutboxModule } from '../erp/outbox/erp-outbox.module';
import { PedidoHistoricoService } from './pedido-historico.service';
import { PedidoHistoricoController } from './pedido-historico.controller';
// src/pedido/pedido.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PedidoService } from './pedido.service';
import { PedidoController } from './pedido.controller';
import { Pedido } from './entities/pedido.entity';
import { PedidoItem } from './entities/pedido-item.entity';
import { MailerModule } from 'src/mailer/mailer.module';
import { PedidoExpirationService } from './pedido-expiration.service';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { TelegramModule } from 'src/telegram/telegram.module';
import { CuponModule } from 'src/cupon/cupon.module';
import { DeliveryConfigModule } from '../delivery-config/delivery-config.module';
import { DiscountRuleModule } from '../discount-rules/discount-rule.module';

@Module({
  imports: [
    // 👇 Se indica la conexión 'back' para la BD propia
    TypeOrmModule.forFeature([Pedido, PedidoItem], 'back'),
    MailerModule,
    WhatsappModule,
    TelegramModule,
    CuponModule,
    ErpModule,
    ErpOutboxModule,
    DeliveryConfigModule,
    DiscountRuleModule,
  ],
  controllers: [PedidoController, PedidoHistoricoController],
  providers: [PedidoService, PedidoExpirationService, PedidoHistoricoService],
  exports: [PedidoService],
})
export class PedidoModule {}
