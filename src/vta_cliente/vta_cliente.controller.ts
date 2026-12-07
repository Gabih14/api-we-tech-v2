import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Put,
  Param,
  Delete,
  BadRequestException,
  Header,
  HttpCode,
  HttpStatus,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthType } from '../common/decorators/auth-type.decorator';
import { VtaClienteService } from './vta_cliente.service';
import { CreateVtaClienteDto } from './dto/create-vta_cliente.dto';
import { UpdateVtaClienteDto } from './dto/update-vta_cliente.dto';
import { CreateClienteDireccionLinkDto } from './dto/create-cliente-direccion-link.dto';

@Controller('vta-cliente')
export class VtaClienteController {
  constructor(
    private readonly vtaClienteService: VtaClienteService,
  ) {}

  @Post('consulta')
  @AuthType('public')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async consultarCliente(@Body('cuit') value: unknown) {
    const cuit = typeof value === 'string' ? value.trim() : '';
    if (!/^(?:[0-9]{11}|[0-9]{2}-[0-9]{8}-[0-9])$/.test(cuit)) {
      throw new BadRequestException('Ingresá un CUIT de 11 dígitos.');
    }

    const resumen = await this.vtaClienteService.findCheckoutSummary(
      cuit.replaceAll('-', ''),
    );
    if (!resumen) throw new NotFoundException('Cliente no encontrado.');

    return resumen;
  }

  @Post()
  async create(@Body() dto: CreateVtaClienteDto) {
    return this.vtaClienteService.create(dto);
  }

  @Post('sync')
  async findOrCreateOrUpdate(@Body() dto: CreateVtaClienteDto) {
    return this.vtaClienteService.findOrCreateOrUpdate(dto);
  }

  @Get()
  async findAll() {
    return this.vtaClienteService.findAll();
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    const cliente = await this.vtaClienteService.findOne(id);
    if (!cliente) {
      throw new NotFoundException(`Cliente con ID ${id} no encontrado`);
    }
    return cliente;
  }

  @Get(':id/direccion-link')
  async findDireccionLink(@Param('id') id: string) {
    return this.vtaClienteService.findDireccionLink(id);
  }

  @Put(':id/direccion-link')
  async saveDireccionLink(
    @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true })) dto: CreateClienteDireccionLinkDto,
  ) {
    return this.vtaClienteService.saveDireccionLink(id, dto);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateVtaClienteDto) {
    const cliente = await this.vtaClienteService.update(id, dto);
    if (!cliente) {
      throw new NotFoundException(`Cliente con ID ${id} no encontrado`);
    }
    return cliente;
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.vtaClienteService.remove(id);
  }

  @Delete(':id/direccion-link')
  async removeDireccionLink(@Param('id') id: string) {
    return this.vtaClienteService.removeDireccionLink(id);
  }
}
