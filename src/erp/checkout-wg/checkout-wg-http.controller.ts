import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthType } from '../../common/decorators/auth-type.decorator';
import { TiendaGuard } from '../../tienda/tienda.guard';
import type { TiendaRequest } from '../../tienda/tienda-context.service';
import type { SolicitudIntentoPresupuestoWg } from './checkout-wg.types';
import { CheckoutWgHttpService } from './checkout-wg-http.service';

@Controller('checkout-wg/v1/intentos')
@AuthType('public') // TiendaGuard exige identidad de invitado firmada + CSRF, no token general.
@UseGuards(TiendaGuard)
export class CheckoutWgHttpController {
  constructor(private readonly service: CheckoutWgHttpService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  confirmar(
    @Req() req: TiendaRequest,
    @Headers('idempotency-key') clave: string,
    @Body() body: SolicitudIntentoPresupuestoWg,
  ) {
    return this.service.confirmar(req.tienda!.propietario, clave, body);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  consultar(@Req() req: TiendaRequest, @Param('id') id: string) {
    return this.service.vista(req.tienda!.propietario, id);
  }

  @Post(':id/conciliar-reserva')
  @Header('Cache-Control', 'no-store')
  conciliar(@Req() req: TiendaRequest, @Param('id') id: string) {
    return this.service.conciliar(req.tienda!.propietario, id);
  }
}
