import type { Pedido } from './entities/pedido.entity';

/** Lista explícita: no entidad ORM, hashes, ficha fiscal, pin ni observaciones internas. */
export function pedidoConsumidor(p: Pedido) {
  return {
    id: p.id,
    external_id: p.external_id,
    estado: p.estado,
    cliente_nombre: p.cliente_nombre,
    total: p.total,
    creado: p.creado,
    aprobado: p.aprobado,
    metodo_pago: p.metodo_pago,
    delivery_method: p.delivery_method,
    costo_envio: p.costo_envio,
    descuento_cupon: p.descuento_cupon,
    codigo_cupon: p.codigo_cupon,
    factura_tipo: p.factura_tipo,
    factura_iva_importe: p.factura_iva_importe,
    comprobante_numero: p.comprobante_numero,
    productos: p.productos?.map((x) => ({
      id: x.id,
      nombre: x.nombre,
      descripcion: x.descripcion,
      cantidad: x.cantidad,
      precio_unitario: x.precio_unitario,
      subtotal: x.subtotal,
    })),
  };
}
