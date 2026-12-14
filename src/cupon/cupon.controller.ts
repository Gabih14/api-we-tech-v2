import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UsePipes,
  ValidationPipe,
  UseGuards,
  HttpException,
  Header,
} from '@nestjs/common';
import {
  CuponConResumenUsos,
  CuponService,
  CuponValidacionExitosa,
} from './cupon.service';
import { CreateCuponDto } from './dto/create-cupon.dto';
import { UpdateCuponDto } from './dto/update-cupon.dto';
import { Cupon } from './entities/cupon.entity';
import { CreateCuponUsoDto } from 'src/cupon_uso/dto/create-cupon_uso.dto';
import { CuponUso } from 'src/cupon_uso/entities/cupon_uso.entity';
import { AuthType } from '../common/decorators/auth-type.decorator';
import { TiendaGuard } from '../tienda/tienda.guard';

@Controller('cupones')
export class CuponController {
  constructor(private readonly cuponService: CuponService) {}

  @Post()
  @AuthType('write')
  @UsePipes(new ValidationPipe({ transform: true }))
  async crear(@Body() crearCuponDto: CreateCuponDto): Promise<Cupon> {
    return this.cuponService.crear(crearCuponDto);
  }

  @Get()
  @AuthType('read')
  async listarActivos(): Promise<CuponConResumenUsos[]> {
    return this.cuponService.listarActivos();
  }

  @Get(':id')
  @AuthType('public')
  @UseGuards(TiendaGuard)
  @Header('Cache-Control', 'no-store')
  async buscarPorId(@Param('id') id: string): Promise<Pick<Cupon,
    'id' | 'descripcion' | 'activo' | 'porcentajeDescuento' |
    'porcentajeDescuentoTarjeta' | 'porcentajeDescuentoTransferencia' |
    'categoriaAplicable' | 'fechaDesde' | 'fechaHasta'>> {
    const c = await this.cuponService.buscarPorId(id);
    return {
      id: c.id, descripcion: c.descripcion, activo: c.activo,
      porcentajeDescuento: c.porcentajeDescuento,
      porcentajeDescuentoTarjeta: c.porcentajeDescuentoTarjeta,
      porcentajeDescuentoTransferencia: c.porcentajeDescuentoTransferencia,
      categoriaAplicable: c.categoriaAplicable, fechaDesde: c.fechaDesde, fechaHasta: c.fechaHasta,
    };
  }

  @Patch(':id')
  @AuthType('write')
  @UsePipes(new ValidationPipe({ transform: true }))
  async actualizar(
    @Param('id') id: string,
    @Body() actualizarCuponDto: UpdateCuponDto,
  ): Promise<Cupon> {
    return this.cuponService.actualizar(id, actualizarCuponDto);
  }

  @Post('usar')
  @AuthType('default')
  @UsePipes(new ValidationPipe({ transform: true }))
  async usarCupon(@Body() usarCuponDto: CreateCuponUsoDto): Promise<CuponUso> {
    return this.cuponService.usarCupon(usarCuponDto);
  }

  @Post('validar')
  @AuthType('public')
  @UseGuards(TiendaGuard)
  @Header('Cache-Control', 'no-store')
  @UsePipes(new ValidationPipe({ transform: true }))
  async validarCupon(
    @Body() usarCuponDto: CreateCuponUsoDto,
  ): Promise<CuponValidacionExitosa> {
    try {
      return await this.cuponService.validarUsoCupon(usarCuponDto);
    } catch (error) {
      if (error instanceof HttpException) {
        const body = error.getResponse();
        if (typeof body === 'object' && body) {
          const safe = body as { code?: string; message?: string; retryable?: boolean };
          throw new HttpException({ code: safe.code, message: safe.message, retryable: false }, error.getStatus());
        }
      }
      throw error;
    }
  }

  @Get(':id/descuento/:modalidad')
  async resolverDescuentoPorModalidad(
    @Param('id') id: string,
    @Param('modalidad') modalidad: string,
  ) {
    return this.cuponService.resolverPorcentajePorModalidad(id, modalidad);
  }

  @Get(':id/estadisticas')
  @AuthType('read')
  async obtenerEstadisticas(@Param('id') id: string): Promise<any> {
    return this.cuponService.obtenerEstadisticas(id);
  }

  @Delete(':id/desactivar')
  @AuthType('write')
  async desactivar(@Param('id') id: string): Promise<Cupon> {
    return this.cuponService.desactivar(id);
  }
}
