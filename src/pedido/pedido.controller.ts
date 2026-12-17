// src/pedido/pedido.controller.ts
import {
  Controller,
  Post,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  Get,
  Param,
  NotFoundException,
  Query,
  ValidationPipe,
  Req,
  Header,
} from '@nestjs/common';
import { CancelarPedidoDto } from './dto/cancelar-pedido.dto';
import { RecuperarPedidoDto } from './dto/recuperar-pedido.dto';
import { PedidoService } from './pedido.service';
import { TiendaGuard } from '../tienda/tienda.guard';
import type { TiendaRequest } from '../tienda/tienda-context.service';
import { pedidoConsumidor } from './pedido-consumidor.dto';
import type { Pedido } from './entities/pedido.entity';
import { CreatePedidoDto } from './dto/create-pedido.dto';
import { ApiTokenGuard } from '../common/guards/api-token.guard';
import { AuthType } from '../common/decorators/auth-type.decorator';
import { GetPedidosDashboardDto } from './dto/get-pedidos-dashboard.dto';
import { Throttle } from '@nestjs/throttler';
import {
  DEFAULT_RATE_LIMIT_NAVE_WEBHOOK,
  DEFAULT_RATE_LIMIT_PEDIDO_CREATE,
  DEFAULT_RATE_LIMIT_TTL_MS,
  RATE_LIMIT_NAVE_WEBHOOK,
  RATE_LIMIT_PEDIDO_CREATE,
  RATE_LIMIT_TTL_MS,
  rateLimitValue,
} from '../common/rate-limit/rate-limit.config';

function respuestaPedido({ erp_camino: _caminoInterno, consumidor_hash: _propietario, ...pedido }: Pedido) {
  return pedido;
}

@Controller('pedido')
@UseGuards(ApiTokenGuard)
export class PedidoController {
  constructor(private readonly pedidoService: PedidoService) {}

  @Post()
  @AuthType('public')
  @UseGuards(TiendaGuard)
  @Header('Cache-Control', 'no-store')
  @Throttle({
    default: {
      ttl: rateLimitValue(RATE_LIMIT_TTL_MS, DEFAULT_RATE_LIMIT_TTL_MS),
      limit: rateLimitValue(
        RATE_LIMIT_PEDIDO_CREATE,
        DEFAULT_RATE_LIMIT_PEDIDO_CREATE,
      ),
    },
  })
  async crear(@Body() dto: CreatePedidoDto, @Req() req: TiendaRequest) {
    const { pedido, naveUrl } = await this.pedidoService.crear(dto, req.tienda!.propietario);
    return { pedido: pedidoConsumidor(pedido), naveUrl };
  }

  @Post('nave-webhook')
  @Throttle({
    default: {
      ttl: rateLimitValue(RATE_LIMIT_TTL_MS, DEFAULT_RATE_LIMIT_TTL_MS),
      limit: rateLimitValue(
        RATE_LIMIT_NAVE_WEBHOOK,
        DEFAULT_RATE_LIMIT_NAVE_WEBHOOK,
      ),
    },
  })
  @AuthType('public')
  @HttpCode(HttpStatus.OK)
  async recibirWebhook(@Body() body: any) {
    console.log('Webhook Nave recibido');

    // ✅ Procesar sincrónico
    // Si hay error, lanza excepción y NestJS retorna 4xx/5xx
    // Si éxito, retorna 200 OK
    const resultado = await this.pedidoService.procesarNotificacionDeNave(body);

    return {
      message: 'Notificación procesada correctamente.',
      estado: resultado.estado,
      ...('estadoPago' in resultado ? { estadoPago: resultado.estadoPago } : {}),
    };
  }

  @Get()
  @AuthType('dashboard')
  async listarDashboard(@Query() query: GetPedidosDashboardDto) {
    const resultado = await this.pedidoService.listarParaDashboard(query);
    return { ...resultado, items: resultado.items.map(respuestaPedido) };
  }

  @Get(':externalId')
  @AuthType('public')
  @UseGuards(TiendaGuard)
  @Header('Cache-Control', 'no-store')
  async getByExternalId(@Param('externalId') externalId: string, @Req() req: TiendaRequest) {
    const pedido = await this.pedidoService.encontrarPropio(externalId, req.tienda!.propietario);
    if (!pedido) {
      throw new NotFoundException(
        'Pedido no disponible.',
      );
    }
    return pedidoConsumidor(pedido);
  }

  @Post(':externalId/cancelar')
  @AuthType('write')
  @HttpCode(HttpStatus.OK)
  async cancelarPedido(
    @Param('externalId') externalId: string,
    @Body(new ValidationPipe({ transform: true })) dto: CancelarPedidoDto,
  ) {
    const pedido = await this.pedidoService.cancelarPedidoPendiente(
      externalId,
      dto?.motivo,
    );
    return {
      message: 'Pedido cancelado correctamente',
      pedido: respuestaPedido(pedido),
    };
  }

  @Post(':externalId/error-stock/notificar-delivery')
  @AuthType('write')
  @HttpCode(HttpStatus.OK)
  async notificarDeliveryErrorStock(@Param('externalId') externalId: string) {
    const pedido =
      await this.pedidoService.notificarDeliveryPedidoErrorStock(externalId);
    return {
      message: 'Mensaje de delivery enviado correctamente',
      pedido: respuestaPedido(pedido),
    };
  }

  @Post(':externalId/aprobar-manual')
  @AuthType('write')
  @HttpCode(HttpStatus.OK)
  async aprobarManual(@Param('externalId') externalId: string) {
    const resultado = await this.pedidoService.aprobarManual(externalId);
    return {
      message: resultado.yaAprobado
        ? 'El pedido ya estaba aprobado manualmente'
        : 'Pedido aprobado manualmente',
      ...resultado,
      pedido: respuestaPedido(resultado.pedido),
    };
  }

  @Post(':externalId/cancelar-manual')
  @AuthType('write')
  @HttpCode(HttpStatus.OK)
  async cancelarManual(
    @Param('externalId') externalId: string,
    @Body(new ValidationPipe({ transform: true })) dto: CancelarPedidoDto,
  ) {
    const resultado = await this.pedidoService.cancelarManual(
      externalId,
      dto?.motivo,
    );
    return {
      message: resultado.yaCancelado
        ? 'El pedido ya estaba cancelado manualmente'
        : 'Pedido cancelado manualmente',
      ...resultado,
      pedido: respuestaPedido(resultado.pedido),
    };
  }

  @Post(':externalId/rechazar')
  @AuthType('write')
  @HttpCode(HttpStatus.OK)
  async rechazarTransferencia(
    @Param('externalId') externalId: string,
    @Body(new ValidationPipe({ transform: true })) dto: CancelarPedidoDto,
  ) {
    const pedido = await this.pedidoService.rechazarTransferencia(
      externalId,
      dto?.motivo,
    );
    return {
      message: 'Pedido rechazado correctamente',
      pedido: respuestaPedido(pedido),
    };
  }

  @Post(':externalId/recuperar')
  @AuthType('write')
  @HttpCode(HttpStatus.OK)
  async recuperar(
    @Param('externalId') externalId: string,
    @Body(new ValidationPipe({ transform: true })) dto: RecuperarPedidoDto,
  ) {
    const pedido = await this.pedidoService.recuperarPedido(
      externalId,
      dto.estado,
    );
    return {
      message: 'Pedido recuperado correctamente',
      pedido: respuestaPedido(pedido),
    };
  }
}
