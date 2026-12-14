import {
  Controller,
  Inject,
  Get,
  Param,
  Query,
  ParseFloatPipe,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NgErpOperations } from '../erp/ng-erp-operations';
import { AuthType } from '../common/decorators/auth-type.decorator';
import { ClerkAuthGuard } from '../auth/clerk-auth.guard';
import { MayoristaGuard } from '../ecommerce-usuarios/mayorista.guard';
import { WgCatalogoService } from '../erp/wg/wg-catalogo.service';

@Controller('stk-item')
export class StkItemController {
  constructor(
    @Inject(NgErpOperations)
    private readonly erp: NgErpOperations,
    private readonly config: ConfigService,
    private readonly catalogo: WgCatalogoService,
  ) {}

  @Get()
  findAll(
    @Query('material') material?: string,
    @Query('submaterial') submaterial?: string,
    @Query('sublinea') sublinea?: string,
    @Query('grupoWeb') grupoWeb?: string,
    @Query('nivel') nivel?: string,
    @Query('aptoAlimentos') aptoAlimentos?: string,
    @Query('marca') marca?: string,
    @Query('color') color?: string,
  ) {
    return this.erp.listarItems({
      material,
      submaterial,
      sublinea,
      grupoWeb,
      nivel,
      aptoAlimentos,
      marca,
      color,
    });
  }

  /** Valores disponibles por clase de atributo, para poblar los selects de filtros. */
  @Get('atributos/facetas')
  getFacetasAtributos() {
    return this.erp.getFacetasAtributos();
  }

  /**
   * Catálogo "armado": todos los ítems agrupados en productos con sus variantes
   * (peso, color, etc.) y atributos, para reemplazar el armado manual en la web.
   */
  @Get('catalogo')
  @AuthType('default', 'dashboard')
  getCatalogo(
    @Query('material') material?: string,
    @Query('submaterial') submaterial?: string,
    @Query('sublinea') sublinea?: string,
    @Query('grupoWeb') grupoWeb?: string,
    @Query('nivel') nivel?: string,
    @Query('aptoAlimentos') aptoAlimentos?: string,
    @Query('marca') marca?: string,
    @Query('color') color?: string,
  ) {
    return this.catalogo.leer({
      material,
      submaterial,
      sublinea,
      grupoWeb,
      nivel,
      aptoAlimentos,
      marca,
      color,
    });
  }

  @Get('catalogo/mayorista')
  @AuthType('public')
  @UseGuards(ClerkAuthGuard, MayoristaGuard)
  async getCatalogoMayorista(
    @Query('material') material?: string,
    @Query('submaterial') submaterial?: string,
    @Query('sublinea') sublinea?: string,
    @Query('grupoWeb') grupoWeb?: string,
    @Query('nivel') nivel?: string,
    @Query('aptoAlimentos') aptoAlimentos?: string,
    @Query('marca') marca?: string,
    @Query('color') color?: string,
  ) {
    const minimumPurchaseKg = Number(
      this.config.getOrThrow<string>('WHOLESALE_MIN_PURCHASE_KG'),
    );
    if (!Number.isFinite(minimumPurchaseKg) || minimumPurchaseKg <= 0) {
      throw new Error('WHOLESALE_MIN_PURCHASE_KG debe ser mayor que cero');
    }

    return {
      minimumPurchaseKg,
      products: await this.catalogo.leer(
        {
          material,
          submaterial,
          sublinea,
          grupoWeb,
          nivel,
          aptoAlimentos,
          marca,
          color,
        },
        true,
      ),
    };
  }

  @Get('costo/:distancia')
  getCostoEnvio(
    @Param('distancia', ParseFloatPipe) distancia: number,
    @Query('provincia') provincia?: string,
    @Query('departamento') departamento?: string,
  ) {
    return this.erp.getCostoEnvio(
      distancia,
      provincia,
      departamento,
    );
  }

  /** Ficha técnica (atributos) de un ítem, fusionando los del padre GENERICO. */
  @Get('envios-clientes')
  @AuthType('dashboard')
  getItemsEnviosAClientes() {
    return this.erp.getItemsEnviosAClientes();
  }

  @Get(':id/atributos')
  getAtributos(@Param('id') id: string) {
    return this.erp.getAtributos(id);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Query('atributos') atributos?: string) {
    const includeAtributos = atributos === 'true' || atributos === '1';
    return this.erp.leerItem(id, includeAtributos);
  }
}
