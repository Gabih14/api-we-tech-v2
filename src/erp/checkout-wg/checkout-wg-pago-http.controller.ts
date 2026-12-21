import { Controller, Get, Header, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AuthType } from '../../common/decorators/auth-type.decorator';
import { TiendaGuard } from '../../tienda/tienda.guard';
import type { TiendaRequest } from '../../tienda/tienda-context.service';
import { CheckoutWgPagoHttpService } from './checkout-wg-pago-http.service';

@Controller('checkout-wg/v1/intentos/:id/pago')
@AuthType('public')
@UseGuards(TiendaGuard)
export class CheckoutWgPagoHttpController {
  constructor(private readonly service: CheckoutWgPagoHttpService) {}

  @Post('preparar')
  @Header('Cache-Control', 'no-store')
  preparar(@Req() req: TiendaRequest, @Param('id') id: string) {
    return this.service.preparar(req.tienda!.propietario, id);
  }

  @Post('conciliar')
  @Header('Cache-Control', 'no-store')
  conciliar(@Req() req: TiendaRequest, @Param('id') id: string) {
    return this.service.conciliar(req.tienda!.propietario, id);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  consultar(@Req() req: TiendaRequest, @Param('id') id: string) {
    return this.service.consultar(req.tienda!.propietario, id);
  }
}
