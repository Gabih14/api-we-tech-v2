import type {
  ClientePedidoERP,
  PedidoParaERP,
  ProductoPedidoERP,
} from '../contracts/pedido-erp';
import type { AltaPedidoWg, RenglonWg } from './wg-contracts';

const ID_WG = /^[A-Za-z0-9._:-]{1,64}$/;
const fechaMendoza = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Mendoza',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function validarExternalIdWg(id: string) {
  if (typeof id !== 'string' || !ID_WG.test(id) || id === '.' || id === '..') {
    throw new Error('externalId inválido para WG');
  }
}

/** Fecha y hora de Mendoza en el formato del ALTA. */
export function fechaPedidoWg(instante: Date): string {
  const fecha = Object.fromEntries(
    fechaMendoza.formatToParts(instante).map((p) => [p.type, p.value]),
  );
  return `${fecha.year}-${fecha.month}-${fecha.day} ${fecha.hour}:${fecha.minute}:${fecha.second}`;
}

function centavos(importe: number): number {
  if (
    !Number.isSafeInteger(importe) ||
    importe < 0 ||
    importe > Number.MAX_SAFE_INTEGER / 10000
  ) {
    throw new Error('Importe en centavos inválido para WG');
  }
  return importe;
}

function precio(diezmilesimas: number): string {
  return (diezmilesimas / 10000).toFixed(diezmilesimas % 100 === 0 ? 2 : 4);
}

export function mapearClienteWg(
  cliente: ClientePedidoERP,
): AltaPedidoWg['cliente'] {
  const { tipo, numero } = cliente.documento;
  const documento = numero.trim().replaceAll('-', '');
  if (
    (tipo === 'CUIT' && !/^\d{11}$/.test(documento)) ||
    (tipo === 'DNI' && !/^\d{7,8}$/.test(documento))
  ) {
    throw new Error('Documento de cliente inválido para WG');
  }
  const nombre =
    cliente.apellido?.trim() && cliente.nombres?.trim()
      ? `${cliente.apellido.trim()}, ${cliente.nombres.trim()}`
      : cliente.razonSocial?.trim();
  const email = cliente.email?.trim();
  const telefono = cliente.telefono?.trim();
  return {
    ...(tipo === 'CUIT' ? { cuit: documento } : { dni: documento }),
    razonSocial: nombre || undefined,
    condicionIva: cliente.condicionIva,
    email: email && !email.includes('*') ? email : undefined,
    telefono: telefono && !telefono.includes('*') ? telefono : undefined,
    domicilio: cliente.domicilio?.trim() || undefined,
    localidad: cliente.localidad?.trim() || undefined,
    provincia: cliente.provincia?.trim() || undefined,
  };
}

function mapearRenglones(
  producto: ProductoPedidoERP,
  bruto: number,
  factorIva: number,
): RenglonWg[] {
  const {
    sku: item,
    cantidad,
    servicio,
    series,
    precioUnitarioAntesDeBonificacionCentavos,
  } = producto;
  if (
    !item.trim() ||
    item.length > 20 ||
    !Number.isFinite(cantidad) ||
    cantidad <= 0 ||
    cantidad > Number.MAX_SAFE_INTEGER ||
    (!servicio && !Number.isInteger(cantidad))
  ) {
    throw new Error('SKU o cantidad inválidos para WG');
  }
  const linea = {
    item,
    cantidad,
    ...(series?.length ? { series: [...series] } : {}),
  };
  if (bruto === 0 && precioUnitarioAntesDeBonificacionCentavos !== undefined) {
    const base = Math.round(
      centavos(precioUnitarioAntesDeBonificacionCentavos) * factorIva,
    );
    return [{ ...linea, precio: precio(base * 100), ajuste: -100 }];
  }
  const unitario = Math.round((bruto * 100) / cantidad);
  if (
    Number.isSafeInteger(unitario) &&
    Math.round((unitario * cantidad) / 100) === bruto
  ) {
    return [{ ...linea, precio: precio(unitario), ajuste: 0 }];
  }
  if (series?.length || !Number.isSafeInteger(cantidad) || cantidad < 2) {
    throw new Error(
      'El precio del renglón no representa el total de la tienda en WG',
    );
  }
  const base = Math.floor(bruto / cantidad);
  return [
    { item, cantidad: cantidad - 1, precio: precio(base * 100), ajuste: 0 },
    {
      item,
      cantidad: 1,
      precio: precio((bruto - base * (cantidad - 1)) * 100),
      ajuste: 0,
    },
  ];
}

export function mapearAltaPedidoWg(pedido: PedidoParaERP): AltaPedidoWg {
  validarExternalIdWg(pedido.externalId);
  const iva = pedido.ivaPorcentaje;
  if (
    !Number.isFinite(iva) ||
    iva < 0 ||
    iva > 100 ||
    (!pedido.factura && iva !== 0)
  ) {
    throw new Error('IVA inválido para WG');
  }
  const factorIva = (100 + iva) / 100;
  let neto = 0;
  let bruto = 0;
  // Redondear sobre el neto acumulado conserva el IVA calculado a nivel de pedido.
  const agregarImporte = (netoRenglon: number) => {
    neto = centavos(neto + centavos(netoRenglon));
    const acumulado = centavos(neto + Math.round((neto * iva) / 100));
    const diferencia = acumulado - bruto;
    bruto = acumulado;
    return diferencia;
  };
  const items = pedido.productos.flatMap((producto) =>
    mapearRenglones(
      producto,
      agregarImporte(producto.subtotalCentavos),
      factorIva,
    ),
  );
  if (!items.length || items.length > 200)
    throw new Error('Cantidad de renglones inválida para WG');
  const envio = pedido.envio;
  const costo =
    envio.modo === 'shipping'
      ? agregarImporte(envio.costoAdicionalCentavos)
      : 0;
  if (bruto !== centavos(pedido.totalCentavos)) {
    throw new Error(
      'El total de WG difiere del importe validado por la tienda',
    );
  }
  const cupon = pedido.cupon?.trim();
  if (cupon && cupon.length > 40)
    throw new Error('Cupón demasiado largo para WG');
  if (
    envio.modo === 'shipping' &&
    (!envio.direccion.trim() || (envio.transporte?.trim().length ?? 0) > 20)
  ) {
    throw new Error('Datos de envío inválidos para WG');
  }
  return {
    origen: 'tienda',
    externalId: pedido.externalId,
    fecha: fechaPedidoWg(pedido.fecha),
    factura: pedido.factura ?? 'X',
    cliente: mapearClienteWg(pedido.cliente),
    items,
    // Los subtotales ya incluyen el cupón y los ajustes de la tienda.
    descuento: { porcentaje: 0, cupon: cupon || null },
    envio: {
      modo: envio.modo === 'pickup' ? 'retira' : 'envio',
      direccion: envio.modo === 'pickup' ? '' : envio.direccion.trim(),
      transporte:
        envio.modo === 'pickup' ? null : envio.transporte?.trim() || null,
      costo: precio(costo * 100),
    },
    pago: {
      medio: pedido.pago.medio === 'online' ? 'NAVE' : 'TRANSFERENCIA',
      estado: 'pendiente',
      importe: precio(bruto * 100),
      ...(pedido.pago.medio === 'online' && pedido.pago.tarjeta
        ? { tarjeta: pedido.pago.tarjeta === 'debit' ? 'debito' : 'credito' }
        : {}),
    },
    reservar: true,
    notas: pedido.notas?.trim() ?? '',
    vendedor: 'WEB',
  };
}
