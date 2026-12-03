import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthType } from '../common/decorators/auth-type.decorator';
import {
  DEFAULT_RATE_LIMIT_NAVE_WEBHOOK_TEST,
  DEFAULT_RATE_LIMIT_TTL_MS,
  RATE_LIMIT_NAVE_WEBHOOK,
  RATE_LIMIT_TTL_MS,
  rateLimitValue,
} from '../common/rate-limit/rate-limit.config';
import { PedidoService } from '../pedido/pedido.service';

@Controller('pedido')
export class NaveWebhookTestController {
  constructor(private readonly pedidoService: PedidoService) {}

  @Post('nave-webhook/test')
  @Throttle({
    default: {
      ttl: rateLimitValue(RATE_LIMIT_TTL_MS, DEFAULT_RATE_LIMIT_TTL_MS),
      limit: rateLimitValue(
        RATE_LIMIT_NAVE_WEBHOOK,
        DEFAULT_RATE_LIMIT_NAVE_WEBHOOK_TEST,
      ),
    },
  })
  @AuthType('public')
  @HttpCode(HttpStatus.OK)
  async testWebhook(@Body() body: unknown) {
    console.log('🧪 Webhook Nave TEST recibido:', body);

    const resultado = await this.pedidoService.procesarNotificacionDeNave(body);

    return {
      message: 'Notificación procesada correctamente.',
      estado: resultado.estado,
      test: true,
    };
  }
}
