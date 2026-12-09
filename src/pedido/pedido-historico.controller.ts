import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiTokenGuard } from '../common/guards/api-token.guard';
import { AuthType } from '../common/decorators/auth-type.decorator';
import { PedidoHistoricoService } from './pedido-historico.service';

@Controller('pedido')
@UseGuards(ApiTokenGuard)
export class PedidoHistoricoController {
  constructor(private readonly historicos: PedidoHistoricoService) {}

  @Get(':externalId/erp-historico')
  @AuthType('read')
  consultar(@Param('externalId') externalId: string) {
    return this.historicos.consultar(externalId);
  }
}
