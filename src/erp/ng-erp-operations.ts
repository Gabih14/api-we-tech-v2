import type { StkItemService } from '../stk-item/stk-item.service';
import type { StkExistenciaService } from '../stk-existencia/stk-existencia.service';
import type { VtaComprobanteService } from '../vta-comprobante/vta-comprobante.service';
import type { CobrosService } from '../vta-comprobante/cobros.service';
import type { VtaClienteService } from '../vta_cliente/vta_cliente.service';
import { AdaptadorERP } from './adaptador-erp';
import type { FilamentIdentity } from '../pricing/discounts';
import type { IdentificadorItemERP } from './contracts/checkout-erp';
import type {
  ReferenciaPedidoERP,
  ReferenciaPedidoParaCobroERP,
} from './contracts/referencia-pedido-erp';

/** Operaciones heredadas de NG y lecturas públicas con sus firmas actuales. */
export abstract class NgErpOperations extends AdaptadorERP {
  abstract leerIdentidadFilamento(item: IdentificadorItemERP): Promise<FilamentIdentity>;
  abstract leerCatalogo(
    ...args: Parameters<StkItemService['getCatalogo']>
  ): ReturnType<StkItemService['getCatalogo']>;
  abstract listarItems(
    ...args: Parameters<StkItemService['findAll']>
  ): ReturnType<StkItemService['findAll']>;
  abstract leerItem(
    ...args: Parameters<StkItemService['findOne']>
  ): ReturnType<StkItemService['findOne']>;
  abstract getAtributos(
    ...args: Parameters<StkItemService['getAtributos']>
  ): ReturnType<StkItemService['getAtributos']>;
  abstract getFacetasAtributos(
    ...args: Parameters<StkItemService['getFacetasAtributos']>
  ): ReturnType<StkItemService['getFacetasAtributos']>;
  abstract getItemsEnviosAClientes(
    ...args: Parameters<StkItemService['getItemsEnviosAClientes']>
  ): ReturnType<StkItemService['getItemsEnviosAClientes']>;
  abstract getCostoEnvio(
    ...args: Parameters<StkItemService['getCostoEnvio']>
  ): ReturnType<StkItemService['getCostoEnvio']>;
  abstract crearPedido(
    ...args: Parameters<StkExistenciaService['reservarStockLote']>
  ): ReturnType<StkExistenciaService['reservarStockLote']>;
  abstract liberar(
    ...args: Parameters<StkExistenciaService['liberarStockLote']>
  ): ReturnType<StkExistenciaService['liberarStockLote']>;
  abstract confirmarStockLote(
    ...args: Parameters<StkExistenciaService['confirmarStockLote']>
  ): ReturnType<StkExistenciaService['confirmarStockLote']>;
  abstract restaurarStockConfirmadoLote(
    ...args: Parameters<StkExistenciaService['restaurarStockConfirmadoLote']>
  ): ReturnType<StkExistenciaService['restaurarStockConfirmadoLote']>;
  abstract obtenerTrazabilidadReserva(
    ...args: Parameters<StkExistenciaService['obtenerTrazabilidadReserva']>
  ): ReturnType<StkExistenciaService['obtenerTrazabilidadReserva']>;
  abstract reconciliarReservasHuerfanas(
    ...args: Parameters<StkExistenciaService['reconciliarReservasHuerfanas']>
  ): ReturnType<StkExistenciaService['reconciliarReservasHuerfanas']>;
  abstract findComprometidosConPedidos(
    ...args: Parameters<StkExistenciaService['findComprometidosConPedidos']>
  ): ReturnType<StkExistenciaService['findComprometidosConPedidos']>;
  abstract restaurarComprometidosSinPedido(
    ...args: Parameters<StkExistenciaService['restaurarComprometidosSinPedido']>
  ): ReturnType<StkExistenciaService['restaurarComprometidosSinPedido']>;
  abstract leerExistencias(
    ...args: Parameters<StkExistenciaService['findAll']>
  ): ReturnType<StkExistenciaService['findAll']>;
  abstract leerExistencia(
    ...args: Parameters<StkExistenciaService['findOne']>
  ): ReturnType<StkExistenciaService['findOne']>;
  abstract crearComprobante(
    ...args: Parameters<VtaComprobanteService['crearDesdePedido']>
  ): ReturnType<VtaComprobanteService['crearDesdePedido']>;
  abstract cancelar(
    tipo: string,
    comprobante: string,
    pedido: ReferenciaPedidoERP,
  ): ReturnType<VtaComprobanteService['eliminarComprobantePorPedido']>;
  abstract registrarCobro(
    ...args: Parameters<CobrosService['cobrarFactura']>
  ): ReturnType<CobrosService['cobrarFactura']>;
  abstract tieneCobroFactura(
    ...args: Parameters<CobrosService['tieneCobroFactura']>
  ): ReturnType<CobrosService['tieneCobroFactura']>;
  abstract tieneCobroFacturaDelPedido(
    tipo: string,
    comprobante: string,
    pedido: ReferenciaPedidoParaCobroERP,
  ): Promise<boolean>;
  abstract comprobanteEliminadoDelPedido(
    tipo: string,
    comprobante: string,
    pedido: ReferenciaPedidoParaCobroERP,
  ): Promise<boolean>;
  abstract resolverContactoCheckout(
    ...args: Parameters<VtaClienteService['resolverContactoCheckout']>
  ): ReturnType<VtaClienteService['resolverContactoCheckout']>;
  abstract actualizarContactoCheckout(
    ...args: Parameters<VtaClienteService['actualizarContactoCheckout']>
  ): ReturnType<VtaClienteService['actualizarContactoCheckout']>;
  abstract ocultarContactoCheckout(
    ...args: Parameters<VtaClienteService['ocultarContactoCheckout']>
  ): ReturnType<VtaClienteService['ocultarContactoCheckout']>;
  abstract saveDireccionLink(
    ...args: Parameters<VtaClienteService['saveDireccionLink']>
  ): ReturnType<VtaClienteService['saveDireccionLink']>;
}
