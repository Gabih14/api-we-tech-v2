import type { StkItemService } from '../stk-item/stk-item.service';
import type { StkExistenciaService } from '../stk-existencia/stk-existencia.service';
import type { VtaComprobanteService } from '../vta-comprobante/vta-comprobante.service';
import type { CobrosService } from '../vta-comprobante/cobros.service';
import type { VtaClienteService } from '../vta_cliente/vta_cliente.service';
import type { StkItem } from '../stk-item/entities/stk-item.entity';
import type { FilamentIdentity } from '../pricing/discounts';

/**
 * E1-1 preserves the existing NG inputs and results.
 * crearPedido reserves stock; cancelar removes the order's ERP document.
 * Order state transitions and compensation order remain in PedidoService.
 * consultarEstado/comprobanteVigente await an agreed ERP meaning; no fake methods.
 */
export abstract class AdaptadorERP {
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
    ...args: Parameters<VtaComprobanteService['eliminarComprobantePorPedido']>
  ): ReturnType<VtaComprobanteService['eliminarComprobantePorPedido']>;
  abstract registrarCobro(
    ...args: Parameters<CobrosService['cobrarFactura']>
  ): ReturnType<CobrosService['cobrarFactura']>;
  abstract tieneCobroFactura(
    ...args: Parameters<CobrosService['tieneCobroFactura']>
  ): ReturnType<CobrosService['tieneCobroFactura']>;
  abstract tieneCobroFacturaDelPedido(
    ...args: Parameters<CobrosService['tieneCobroFacturaDelPedido']>
  ): ReturnType<CobrosService['tieneCobroFacturaDelPedido']>;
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

  abstract leerItemCheckout(id: string): Promise<StkItem | null>;
  abstract leerIdentidadFilamento(item: StkItem): Promise<FilamentIdentity>;
}
