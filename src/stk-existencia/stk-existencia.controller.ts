import { NgErpOperations } from '../erp/ng-erp-operations';
import {
  Controller,
  Inject,
  Get,
  Post,
  Body,
  Param,
  Delete,
  Patch,
  Query,
} from '@nestjs/common';
import { StkExistenciaService } from './stk-existencia.service';
import { CreateStkExistenciaDto } from './dto/create-stk-existencia.dto';
import { UpdateStkExistenciaDto } from './dto/update-stk-existencia.dto';
import { AuthType } from '../common/decorators/auth-type.decorator';

@Controller('stk-existencia')
export class StkExistenciaController {
  constructor(
    private readonly stkExistenciaService: StkExistenciaService,
    @Inject(NgErpOperations) private readonly erp: NgErpOperations,
  ) {}

  @Post()
  async create(@Body() createStkExistenciaDto: CreateStkExistenciaDto) {
    return this.stkExistenciaService.create(createStkExistenciaDto);
  }

  @Get()
  async findAll() {
    return this.erp.leerExistencias();
  }

  @Get('comprometidos')
  @AuthType('dashboard')
  async findComprometidosConPedidos() {
    return this.erp.findComprometidosConPedidos();
  }

  @Post('comprometidos/sin-pedido/restaurar')
  @AuthType('write')
  async restaurarComprometidosSinPedido() {
    return this.erp.restaurarComprometidosSinPedido();
  }

  @Post('reservas/reconciliar')
  @AuthType('write')
  async reconciliarReservas(
    @Query('antiguedadMinutos') antiguedadMinutos?: string,
  ) {
    return this.erp.reconciliarReservasHuerfanas(
      Number(antiguedadMinutos) || 30,
    );
  }

  @Get('reservas/:externalId')
  @AuthType('dashboard')
  async obtenerTrazabilidadReserva(@Param('externalId') externalId: string) {
    return this.erp.obtenerTrazabilidadReserva(externalId);
  }

  @Get(':item/:deposito')
  async findOne(
    @Param('item') item: string,
    @Param('deposito') deposito: string,
  ) {
    return this.erp.leerExistencia(item, deposito);
  }

  @Patch(':item/:deposito')
  async update(
    @Param('item') item: string,
    @Param('deposito') deposito: string,
    @Body() updateStkExistenciaDto: UpdateStkExistenciaDto,
  ) {
    return this.stkExistenciaService.update(
      item,
      deposito,
      updateStkExistenciaDto,
    );
  }

  @Delete(':item/:deposito')
  async remove(
    @Param('item') item: string,
    @Param('deposito') deposito: string,
  ) {
    return this.stkExistenciaService.remove(item, deposito);
  }
}
