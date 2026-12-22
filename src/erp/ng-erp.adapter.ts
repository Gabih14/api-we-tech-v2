import { exigirEscrituraErp } from './erp-write-policy';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NgErpOperations } from './ng-erp-operations';
import type { IdentificadorItemERP, ItemCheckoutERP } from './contracts/checkout-erp';
import { StkItemService } from '../stk-item/stk-item.service';
import { StkExistenciaService } from '../stk-existencia/stk-existencia.service';
import { VtaComprobanteService } from '../vta-comprobante/vta-comprobante.service';
import { CobrosService } from '../vta-comprobante/cobros.service';
import { VtaClienteService } from '../vta_cliente/vta_cliente.service';
import { StkItem } from '../stk-item/entities/stk-item.entity';
import { StkAtributo } from '../stk-item/entities/stk-atributo.entity';
import { StkAtributoNodo } from '../stk-item/entities/stk-atributo-nodo.entity';
import { FilamentIdentity } from '../pricing/discounts';

@Injectable()
export class NgErpAdapter extends NgErpOperations {
  constructor(
    private readonly items: StkItemService,
    private readonly stock: StkExistenciaService,
    private readonly comprobantes: VtaComprobanteService,
    private readonly cobros: CobrosService,
    private readonly clientes: VtaClienteService,
    @InjectRepository(StkItem)
    private readonly itemRepo: Repository<StkItem>,
    @InjectRepository(StkAtributoNodo)
    private readonly atributoNodoRepo: Repository<StkAtributoNodo>,
  ) {
    super();
  }

  leerCatalogo(
    ...args: Parameters<StkItemService['getCatalogo']>
  ): ReturnType<StkItemService['getCatalogo']> {
    return this.items.getCatalogo(...args);
  }

  listarItems(
    ...args: Parameters<StkItemService['findAll']>
  ): ReturnType<StkItemService['findAll']> {
    return this.items.findAll(...args);
  }

  leerItem(
    ...args: Parameters<StkItemService['findOne']>
  ): ReturnType<StkItemService['findOne']> {
    return this.items.findOne(...args);
  }

  getAtributos(
    ...args: Parameters<StkItemService['getAtributos']>
  ): ReturnType<StkItemService['getAtributos']> {
    return this.items.getAtributos(...args);
  }

  getFacetasAtributos(
    ...args: Parameters<StkItemService['getFacetasAtributos']>
  ): ReturnType<StkItemService['getFacetasAtributos']> {
    return this.items.getFacetasAtributos(...args);
  }

  getItemsEnviosAClientes(
    ...args: Parameters<StkItemService['getItemsEnviosAClientes']>
  ): ReturnType<StkItemService['getItemsEnviosAClientes']> {
    return this.items.getItemsEnviosAClientes(...args);
  }

  getCostoEnvio(
    ...args: Parameters<StkItemService['getCostoEnvio']>
  ): ReturnType<StkItemService['getCostoEnvio']> {
    return this.items.getCostoEnvio(...args);
  }

  crearPedido(
    ...args: Parameters<StkExistenciaService['reservarStockLote']>
  ): ReturnType<StkExistenciaService['reservarStockLote']> {
    exigirEscrituraErp();
    return this.stock.reservarStockLote(...args);
  }

  liberar(
    ...args: Parameters<StkExistenciaService['liberarStockLote']>
  ): ReturnType<StkExistenciaService['liberarStockLote']> {
    exigirEscrituraErp();
    return this.stock.liberarStockLote(...args);
  }

  confirmarStockLote(
    ...args: Parameters<StkExistenciaService['confirmarStockLote']>
  ): ReturnType<StkExistenciaService['confirmarStockLote']> {
    exigirEscrituraErp();
    return this.stock.confirmarStockLote(...args);
  }

  restaurarStockConfirmadoLote(
    ...args: Parameters<StkExistenciaService['restaurarStockConfirmadoLote']>
  ): ReturnType<StkExistenciaService['restaurarStockConfirmadoLote']> {
    exigirEscrituraErp();
    return this.stock.restaurarStockConfirmadoLote(...args);
  }

  obtenerTrazabilidadReserva(
    ...args: Parameters<StkExistenciaService['obtenerTrazabilidadReserva']>
  ): ReturnType<StkExistenciaService['obtenerTrazabilidadReserva']> {
    return this.stock.obtenerTrazabilidadReserva(...args);
  }

  reconciliarReservasHuerfanas(
    ...args: Parameters<StkExistenciaService['reconciliarReservasHuerfanas']>
  ): ReturnType<StkExistenciaService['reconciliarReservasHuerfanas']> {
    exigirEscrituraErp();
    return this.stock.reconciliarReservasHuerfanas(...args);
  }

  findComprometidosConPedidos(
    ...args: Parameters<StkExistenciaService['findComprometidosConPedidos']>
  ): ReturnType<StkExistenciaService['findComprometidosConPedidos']> {
    return this.stock.findComprometidosConPedidos(...args);
  }

  restaurarComprometidosSinPedido(
    ...args: Parameters<StkExistenciaService['restaurarComprometidosSinPedido']>
  ): ReturnType<StkExistenciaService['restaurarComprometidosSinPedido']> {
    exigirEscrituraErp();
    return this.stock.restaurarComprometidosSinPedido(...args);
  }

  leerExistencias(
    ...args: Parameters<StkExistenciaService['findAll']>
  ): ReturnType<StkExistenciaService['findAll']> {
    return this.stock.findAll(...args);
  }

  leerExistencia(
    ...args: Parameters<StkExistenciaService['findOne']>
  ): ReturnType<StkExistenciaService['findOne']> {
    return this.stock.findOne(...args);
  }

  crearComprobante(
    ...args: Parameters<VtaComprobanteService['crearDesdePedido']>
  ): ReturnType<VtaComprobanteService['crearDesdePedido']> {
    exigirEscrituraErp();
    return this.comprobantes.crearDesdePedido(...args);
  }

  cancelar(
    ...args: Parameters<VtaComprobanteService['eliminarComprobantePorPedido']>
  ): ReturnType<VtaComprobanteService['eliminarComprobantePorPedido']> {
    exigirEscrituraErp();
    return this.comprobantes.eliminarComprobantePorPedido(...args);
  }

  registrarCobro(
    ...args: Parameters<CobrosService['cobrarFactura']>
  ): ReturnType<CobrosService['cobrarFactura']> {
    exigirEscrituraErp();
    return this.cobros.cobrarFactura(...args);
  }

  tieneCobroFactura(
    ...args: Parameters<CobrosService['tieneCobroFactura']>
  ): ReturnType<CobrosService['tieneCobroFactura']> {
    return this.cobros.tieneCobroFactura(...args);
  }

  tieneCobroFacturaDelPedido(
    ...args: Parameters<CobrosService['tieneCobroFacturaDelPedido']>
  ): ReturnType<CobrosService['tieneCobroFacturaDelPedido']> {
    return this.cobros.tieneCobroFacturaDelPedido(...args);
  }

  comprobanteEliminadoDelPedido(
    ...args: Parameters<CobrosService['comprobanteEliminadoDelPedido']>
  ): ReturnType<CobrosService['comprobanteEliminadoDelPedido']> {
    return this.cobros.comprobanteEliminadoDelPedido(...args);
  }

  resolverContactoCheckout(
    ...args: Parameters<VtaClienteService['resolverContactoCheckout']>
  ): ReturnType<VtaClienteService['resolverContactoCheckout']> {
    return this.clientes.resolverContactoCheckout(...args);
  }

  actualizarContactoCheckout(
    ...args: Parameters<VtaClienteService['actualizarContactoCheckout']>
  ): ReturnType<VtaClienteService['actualizarContactoCheckout']> {
    exigirEscrituraErp();
    return this.clientes.actualizarContactoCheckout(...args);
  }

  ocultarContactoCheckout(
    ...args: Parameters<VtaClienteService['ocultarContactoCheckout']>
  ): ReturnType<VtaClienteService['ocultarContactoCheckout']> {
    return this.clientes.ocultarContactoCheckout(...args);
  }

  saveDireccionLink(
    ...args: Parameters<VtaClienteService['saveDireccionLink']>
  ): ReturnType<VtaClienteService['saveDireccionLink']> {
    return this.clientes.saveDireccionLink(...args);
  }

  async leerItemCheckout(id: string): Promise<ItemCheckoutERP | null> {
    const item = await this.itemRepo.findOne({
      where: { id },
      relations: ['stkPrecios', 'stkPrecios.moneda'],
    });
    if (!item) return null;

    return {
      id: item.id,
      idPadre: item.idPadre,
      grupo: item.grupo,
      descripcion: item.descripcion,
      precios: item.stkPrecios?.map(({ lista, precioVta, moneda }) => ({
        lista,
        precioVta,
        moneda: moneda && { id: moneda.id, cotizacion: moneda.cotizacion },
      })),
    };
  }

  async leerIdentidadFilamento(item: IdentificadorItemERP): Promise<FilamentIdentity> {
    const arboles = item.idPadre ? [item.id, item.idPadre] : [item.id];
    const rows = await this.atributoNodoRepo
      .createQueryBuilder('n')
      .innerJoin(StkAtributo, 'a', 'a.id = n.atributo')
      .select('n.arbol', 'arbol')
      .addSelect('a.clase', 'clase')
      .addSelect('a.nombre', 'valor')
      .where('n.arbol IN (:...arboles)', { arboles })
      .andWhere('a.clase IN (:...clases)', { clases: ['Marca', 'Material'] })
      .getRawMany<{ arbol: string; clase: string; valor: string }>();

    // El valor propio del item gana sobre el heredado del padre.
    const valor = (clase: string): string | null =>
      (
        rows.find((r) => r.arbol === item.id && r.clase === clase) ??
        rows.find((r) => r.clase === clase)
      )?.valor ?? null;

    return {
      category: item.grupo,
      marca: valor('Marca'),
      material: valor('Material'),
    };
  }
}
