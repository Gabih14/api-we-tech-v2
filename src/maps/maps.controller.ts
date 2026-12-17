import { Controller, Post, Body, ValidationPipe, UseGuards, Header } from '@nestjs/common';
import { AuthType } from '../common/decorators/auth-type.decorator';
import { TiendaGuard } from '../tienda/tienda.guard';
import { MapsService } from './maps.service';
import { GetDistanceDto } from './dto/get-distance.dto';
import { Throttle } from '@nestjs/throttler';
import {
  DEFAULT_RATE_LIMIT_MAPS_DISTANCE,
  DEFAULT_RATE_LIMIT_TTL_MS,
  RATE_LIMIT_MAPS_DISTANCE,
  RATE_LIMIT_TTL_MS,
  rateLimitValue,
} from '../common/rate-limit/rate-limit.config';

@Controller('maps')
export class MapsController {
  constructor(private readonly mapsService: MapsService) {}

  @Post('distance')
  @AuthType('public')
  @UseGuards(TiendaGuard)
  @Header('Cache-Control', 'no-store')
  @Throttle({
    default: {
      ttl: rateLimitValue(RATE_LIMIT_TTL_MS, DEFAULT_RATE_LIMIT_TTL_MS),
      limit: rateLimitValue(
        RATE_LIMIT_MAPS_DISTANCE,
        DEFAULT_RATE_LIMIT_MAPS_DISTANCE,
      ),
    },
  })
  async getDistance(@Body(new ValidationPipe({ transform: true })) dto: GetDistanceDto) {
    return await this.mapsService.getDistanceToDestination(dto.address, dto.city, {
      province: dto.province || dto.region || dto.provincia,
      country: dto.country || dto.pais,
      postalCode: dto.postalCode || dto.postal_code || dto.codigoPostal || dto.codigo_postal,
      pin: dto.pin,
    });
  }
}
