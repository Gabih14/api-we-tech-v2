import { Body, Controller, Header, Post, Req, UseGuards } from '@nestjs/common';
import { AuthType } from '../../common/decorators/auth-type.decorator';
import { TiendaGuard } from '../../tienda/tienda.guard';
import type { TiendaRequest } from '../../tienda/tienda-context.service';
import { CheckoutWgV3Service } from './checkout-wg-v3.service';
import type {
  RevalidacionCotizacionWgV3,
  SolicitudCotizacionWgV3,
} from './checkout-wg-v3.types';

@Controller('checkout-wg/v1/cotizaciones')
@AuthType('public')
@UseGuards(TiendaGuard)
export class CheckoutWgV3Controller {
  constructor(private readonly service: CheckoutWgV3Service) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  quote(@Body() body: SolicitudCotizacionWgV3, @Req() request: TiendaRequest) {
    return this.service.quote(body, request.tienda!.propietario);
  }

  @Post('revalidar')
  @Header('Cache-Control', 'no-store')
  revalidate(
    @Body() body: RevalidacionCotizacionWgV3,
    @Req() request: TiendaRequest,
  ) {
    return this.service.revalidate(body, request.tienda!.propietario);
  }
}
