import { Controller, ForbiddenException, Get, UseGuards } from '@nestjs/common';
import { ApiTokenGuard } from '../common/guards/api-token.guard';
import { AuthType } from '../common/decorators/auth-type.decorator';

@Controller('pedido')
@UseGuards(ApiTokenGuard)
export class PedidoHistoricoController {
  @Get(':externalId/erp-historico')
  @AuthType('read')
  consultar(): never {
    // No existe autorizacion administrativa verificable; un token compartido no basta.
    throw new ForbiddenException({
      code: 'ERR_HISTORICO_DESHABILITADO',
      message: 'La consulta de historicos esta temporalmente deshabilitada.',
    });
  }
}
