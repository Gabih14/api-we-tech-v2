import { exigirComprasHabilitadas, exigirEscrituraErp, escriturasErpBloqueadas } from '../erp/erp-write-policy';
import type { NgErpOperations } from '../erp/ng-erp-operations';
import { ErpResolver } from '../erp/erp-resolver.service';
import { ErpOutboxService } from '../erp/outbox/erp-outbox.service';
import { mapearPagoNaveWg } from './nave-payment-wg.mapper';
import { estadoVerificadoNave } from './nave-payment-verification';
// src/pedido/pedido.service.ts
import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Pedido } from './entities/pedido.entity';
import { Brackets, Repository } from 'typeorm';
import { CreatePedidoDto } from './dto/create-pedido.dto';
import {
  StockConfirmado,
  StockReservado,
} from 'src/stk-existencia/stk-existencia.service';
import type { ItemCheckoutERP } from '../erp/contracts/checkout-erp';
import { PedidoItem } from './entities/pedido-item.entity';
import { v4 as uuidv4 } from 'uuid';
import { ConfigService } from '@nestjs/config';
import { MailerService } from 'src/mailer/mailer.service';
import { WhatsappService } from 'src/whatsapp/whatsapp.service';
import { TelegramService } from 'src/telegram/telegram.service';
import { GetPedidosDashboardDto } from './dto/get-pedidos-dashboard.dto';
import { CuponService } from 'src/cupon/cupon.service';
import { CuponCategoriaAplicable } from 'src/cupon/entities/cupon.entity';
import {
  FILAMENT_CATEGORIES,
  getDiscountPercentageForFilament,
  isEligibleForQuantityDiscountByAttributes,
  parseProductWeightFromDescription,
  FilamentIdentity,
  getComplementPresentation,
  getComplementDiscountPercentage,
  getMateComboComponent,
  MATE_COMBO_DISCOUNTS,
  isComplement,
} from 'src/pricing/discounts';
import {
  DeliveryConfigService,
  DeliveryQuote,
} from '../delivery-config/delivery-config.service';
import { mapNavePaymentToCobroInput } from './nave-payment.mapper';
import { DiscountShadowService } from '../discount-rules/discount-shadow.service';

type PedidoMetodoPago = 'online' | 'transfer';

const FREE_SHIPPING_MIN_WEIGHT_KG = 10;
const FREE_SHIPPING_RECORDED_PRICE_SURCHARGE = 1000;
const ALERTA_IMPORTES_EMAIL = 'virtual.hache@gmail.com';
// TODO impresoras: cuando se vendan por la web, no deben usar IVA 21%.
// Las impresoras tributan 10.5%, por lo que hay que resolver la alicuota por producto.
const FACTURA_IVA_PORCENTAJE = 21;

interface PedidoProductoCalculado {
  nombre: string;
  cantidad: number;
  precio_base_unitario: number;
  precio_unitario: number;
  subtotal: number;
  precio_unitario_bruto?: number;
  subtotal_bruto?: number;
  ajuste_porcentaje: number | null;
  descuento_cupon_aplicado: number;
}

interface PedidoProductoMismatch {
  nombre: string;
  expected: {
    precio_unitario?: number;
    subtotal?: number;
  };
  received: {
    precio_unitario?: number;
    subtotal?: number;
  };
}

interface PedidoProductoPrecargado {
  producto: CreatePedidoDto['productos'][number];
  item: ItemCheckoutERP;
  peso?: number;
  esProductoEnvio: boolean;
  categoriaProducto: CuponCategoriaAplicable;
  aplicaDescuentoDiferencialPorCantidad: boolean;
  identidad: FilamentIdentity;
}

interface PedidoCuponResolucion {
  porcentaje: number;
  categoriaAplicable: CuponCategoriaAplicable | null;
}

@Injectable()
export class PedidoService {
  private readonly logger = new Logger(PedidoService.name);
  private readonly transferenciasEnAprobacion = new Set<string>();

  constructor(
    @InjectRepository(Pedido, 'back') // 👈 Base de datos propia
    private readonly pedidoRepo: Repository<Pedido>,

    private readonly erpResolver: ErpResolver,

    private readonly configService: ConfigService,

    private readonly mailerService: MailerService,

    private readonly whatsappService: WhatsappService,

    private readonly telegramService: TelegramService,

    private readonly cuponService: CuponService,

    private readonly deliveryConfigService: DeliveryConfigService,
    private readonly wgOutbox: ErpOutboxService,
    private readonly discountShadow?: DiscountShadowService,
  ) {}

  // 🧾 Crear pedido e intención de pago
  async crear(
    dto: CreatePedidoDto,
    propietario?: string,
  ): Promise<{ pedido: Pedido; naveUrl: string }> {
    exigirComprasHabilitadas();
    if (!dto.productos || dto.productos.length === 0) {
      throw new HttpException(
        {
          code: 'ERR_VALIDATION_PRODUCTS',
          message: 'Debes incluir al menos un producto.',
          retryable: false,
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const erpCamino = this.erpResolver.caminoPedidoNuevo();
    const erp = this.erpResolver.resolver(erpCamino);
    const contacto =
      dto.contacto !== undefined
        ? await erp.resolverContactoCheckout(
            dto.cliente_cuit,
            dto.contacto,
            { email: dto.email, telefono: dto.telefono },
          )
        : null;
    if (contacto) {
      dto = {
        ...dto,
        cliente_cuit: contacto.clienteId,
        email: contacto.email,
        cliente_mail: contacto.email,
        telefono: contacto.telefono,
        mobile: contacto.telefono,
      };
    }
    if (
      [dto.email, dto.cliente_mail, dto.telefono, dto.mobile].some(
        (valor) => typeof valor === 'string' && valor.includes('*'),
      )
    ) {
      throw new BadRequestException(
        'Enviá datos completos o indicá usarExistente en contacto.',
      );
    }

    const cotizacionEnvio = await this.resolverCotizacionEnvio(dto);
    const productoEnvioCotizadoId = cotizacionEnvio?.itemId;

    if (dto.codigo_cupon) {
      await this.cuponService.validarUsoCupon({
        cupon_id: dto.codigo_cupon,
        cuit: dto.cliente_cuit,
      });
    }

    const metodoPago = dto.metodo_pago ?? 'online';
    const facturaTipo =
      dto.factura_tipo === 'A' || dto.factura_tipo === 'B'
        ? dto.factura_tipo
        : null;
    const requiereFactura = facturaTipo !== null;
    const cuponResolucion = await this.resolverCuponPedido(
      dto.codigo_cupon,
      metodoPago,
    );
    const productosPrecargados: PedidoProductoPrecargado[] = [];
    let cantidadTotalDescuentoDiferencial = 0;
    const cantidadesComplementos = new Map<string, number>();
    const productosCalculados: PedidoProductoCalculado[] = [];
    const productosValidados: PedidoItem[] = [];
    const diferenciasProductos: PedidoProductoMismatch[] = [];
    let pesoTotalKg = 0;

    for (const producto of dto.productos) {
      const item = await erp.leerItemCheckout(producto.nombre);

      if (!item) {
        throw new NotFoundException(
          `Producto '${producto.nombre}' no existe en catálogo.`,
        );
      }

      const cantidad = this.obtenerCantidadProducto(producto);
      const presentacion = getComplementPresentation(item);
      if (presentacion) {
        cantidadesComplementos.set(
          presentacion,
          (cantidadesComplementos.get(presentacion) ?? 0) + cantidad,
        );
      }
      const esProductoEnvio = this.esProductoEnvioPedido(
        producto.nombre,
        productoEnvioCotizadoId,
      );
      const categoriaProducto = this.derivarCategoriaProducto(item.grupo);
      // En ENV-<n>K-GM-DELIVERY, la K representa kilometros de delivery,
      // no kilos. Estos productos no participan del peso para envio gratis.
      const peso = esProductoEnvio
        ? undefined
        : parseProductWeightFromDescription(item.descripcion);
      if (!esProductoEnvio) {
        pesoTotalKg += (peso ?? 0) * cantidad;
      }
      // Identidad (Marca+Material) desde atributos: base confiable para el
      // descuento por cantidad, en vez de parsear prefijos del id.
      const identidad: FilamentIdentity = esProductoEnvio
        ? { category: item.grupo }
        : await erp.leerIdentidadFilamento(item);
      const aplicaDescuentoDiferencialPorCantidad =
        !esProductoEnvio &&
        isEligibleForQuantityDiscountByAttributes(identidad, peso ?? 0);

      if (aplicaDescuentoDiferencialPorCantidad) {
        cantidadTotalDescuentoDiferencial += cantidad;
      }

      productosPrecargados.push({
        producto,
        item,
        peso,
        esProductoEnvio,
        categoriaProducto,
        aplicaDescuentoDiferencialPorCantidad,
        identidad,
      });
    }

    // Un SKU repetido representa la misma presentacion, tambien al redondear y armar pares.
    const componentesPorSku = new Map<string, PedidoProductoPrecargado>();
    for (let indice = 0; indice < productosPrecargados.length; indice++) {
      const entrada = productosPrecargados[indice];
      if (metodoPago !== 'transfer' || !getMateComboComponent(entrada.item))
        continue;
      const anterior = componentesPorSku.get(entrada.item.id);
      if (!anterior) {
        componentesPorSku.set(entrada.item.id, entrada);
        continue;
      }
      const lineas = dto.productos.filter((p) => p.nombre === entrada.item.id);
      const cantidad = lineas.reduce((suma, p) => suma + p.cantidad, 0);
      const conPrecio = lineas.filter((p) => p.precio_unitario !== undefined);
      const conSubtotal = lineas.filter((p) => p.subtotal !== undefined);
      anterior.producto = {
        nombre: entrada.item.id,
        cantidad,
        precio_unitario: conPrecio.length
          ? (requiereFactura ? this.redondear2 : this.redondearPrecio)(
              conPrecio.reduce(
                (suma, p) => suma + p.precio_unitario! * p.cantidad,
                0,
              ) / conPrecio.reduce((suma, p) => suma + p.cantidad, 0),
            )
          : undefined,
        subtotal: conSubtotal.length
          ? this.redondear2(
              (conSubtotal.reduce((suma, p) => suma + p.subtotal!, 0) *
                cantidad) /
                conSubtotal.reduce((suma, p) => suma + p.cantidad, 0),
            )
          : undefined,
      };
      productosPrecargados.splice(indice--, 1);
    }

    if (
      cuponResolucion.categoriaAplicable &&
      !productosPrecargados.some(
        ({ esProductoEnvio, categoriaProducto }) =>
          !esProductoEnvio &&
          categoriaProducto === cuponResolucion.categoriaAplicable,
      )
    ) {
      throw new BadRequestException({
        code: 'COUPON_NOT_APPLICABLE',
        message: `Cupon valido solo para productos de categoria ${cuponResolucion.categoriaAplicable}`,
        retryable: false,
        details: {
          categoriaAplicable: cuponResolucion.categoriaAplicable,
        },
      });
    }

    const aplicaEnvioGratisPorPeso =
      dto.tipo_envio === 'shipping' &&
      pesoTotalKg >= FREE_SHIPPING_MIN_WEIGHT_KG;

    const gruposCalculados: PedidoProductoCalculado[][] = [];
    const calcular = (
      entrada: PedidoProductoPrecargado,
      cantidad: number,
      combo?: number,
    ) => {
      const presentacion = getComplementPresentation(entrada.item);
      return this.calcularProductoPedido(
        cantidad === entrada.producto.cantidad && combo === undefined
          ? entrada.producto
          : { nombre: entrada.producto.nombre, cantidad },
        entrada.item,
        this.obtenerPorcentajeCuponAplicable(
          cuponResolucion,
          entrada.esProductoEnvio,
          entrada.categoriaProducto,
        ),
        metodoPago,
        entrada.peso,
        presentacion
          ? cantidadesComplementos.get(presentacion)
          : entrada.aplicaDescuentoDiferencialPorCantidad
            ? cantidadTotalDescuentoDiferencial
            : undefined,
        entrada.esProductoEnvio,
        requiereFactura,
        entrada.identidad,
        aplicaEnvioGratisPorPeso,
        combo,
        cotizacionEnvio?.deliveryConfigId == null,
      );
    };
    for (const entrada of productosPrecargados) {
      gruposCalculados.push([calcular(entrada, entrada.producto.cantidad)]);
    }
    if (metodoPago === 'transfer') {
      this.aplicarCombosMate(productosPrecargados, gruposCalculados, calcular);
    }

    if (this.discountShadow) {
      void this.discountShadow.compare({
        source: 'PEDIDO',
        paymentMethod: metodoPago,
        rounding: 'integer',
        products: productosPrecargados
          .map((entrada, index) => ({ entrada, partes: gruposCalculados[index] }))
          .filter(({ entrada }) => !entrada.esProductoEnvio)
          .map(({ entrada, partes }, index) => ({
            key: `${index}:${entrada.item.id}`,
            sku: entrada.item.id,
            parentSku: entrada.item.idPadre,
            category: entrada.item.grupo,
            attributes: {
              Marca: entrada.identidad.marca,
              Material: entrada.identidad.material,
            },
            netWeightGrams:
              entrada.peso === undefined ? null : entrada.peso * 1000,
            quantity: partes.reduce((sum, parte) => sum + parte.cantidad, 0),
            unitPrice: partes[0].precio_base_unitario,
            couponPercentage: this.obtenerPorcentajeCuponAplicable(
              cuponResolucion,
              false,
              entrada.categoriaProducto,
            ),
            legacyParts: partes.map((parte) => ({
              quantity: parte.cantidad,
              percentage: parte.ajuste_porcentaje ?? 0,
              subtotal: parte.subtotal,
              origin:
                parte.descuento_cupon_aplicado > 0
                  ? 'coupon'
                  : parte.ajuste_porcentaje
                    ? 'product'
                    : 'none',
            })),
          })),
      });
    }

    for (const [indice, { producto, item }] of productosPrecargados.entries()) {
      const partes = gruposCalculados[indice];
      const productoCalculado = this.agregarPartesProducto(
        partes,
        requiereFactura,
      );
      const diferenciaProducto = this.obtenerDiferenciaProducto(
        producto,
        productoCalculado,
        requiereFactura,
      );

      if (diferenciaProducto) {
        diferenciasProductos.push(diferenciaProducto);
      }

      productosCalculados.push(...partes);
      productosValidados.push(
        ...partes.map((parte) =>
          this.pedidoItemDesdeCalculo(parte, item.descripcion),
        ),
      );
    }

    const productosNetosSinRedondear = productosValidados.reduce(
      (acc, producto) => acc + Number(producto.subtotal ?? 0),
      0,
    );
    const productosNetos = requiereFactura
      ? this.redondear2(productosNetosSinRedondear)
      : this.redondearPrecio(productosNetosSinRedondear);
    const descuentoCupon = this.redondearPrecio(
      productosCalculados.reduce(
        (acc, producto) => acc + producto.descuento_cupon_aplicado,
        0,
      ),
    );
    const costoEnvioDesdeProducto = this.obtenerCostoEnvioDesdeProductos(
      productosValidados,
      productoEnvioCotizadoId,
    );
    const costoEnvioCalculado =
      costoEnvioDesdeProducto ??
      this.calcularCostoEnvioPedido(dto, pesoTotalKg);
    const costoEnvioAdicional =
      costoEnvioDesdeProducto == null ? costoEnvioCalculado : 0;
    const subtotalSinIva = requiereFactura
      ? this.redondear2(productosNetos + costoEnvioAdicional)
      : this.redondearPrecio(productosNetos + costoEnvioAdicional);
    const facturaIvaImporte = facturaTipo
      ? this.calcularIvaFacturaImporte(subtotalSinIva)
      : null;
    const totalCalculado = subtotalSinIva + (facturaIvaImporte ?? 0);

    await this.validarTotalesRecibidos(dto, {
      total: totalCalculado,
      descuento_cupon: descuentoCupon,
      productos: diferenciasProductos,
      costo_envio: costoEnvioCalculado,
      subtotal_sin_iva: subtotalSinIva,
      factura_iva_importe: facturaIvaImporte,
    });

    const externalId = uuidv4().replace(/-/g, '');
    const reservas = await erp.crearPedido(
      productosValidados.map((producto) => ({
        item: producto.nombre,
        cantidad: producto.cantidad,
      })),
      { externalId },
    );
    if (metodoPago === 'transfer') {
      await this.registrarStockObservado(
        erp,
        externalId,
        reservas,
        'DESPUES_RESERVA',
      );
    }
    reservas.forEach((reserva, index) => {
      productosValidados[index].deposito_reserva = reserva.deposito;
    });
    const reservasRealizadas: PedidoItem[] = productosValidados;

    const direccionCliente = {
      calle: dto.billing_address?.street || dto.calle || '',
      numero: dto.billing_address?.number || '',
      ciudad: dto.billing_address?.city || dto.ciudad || '',
      region: dto.billing_address?.region || dto.region || '',
      pais: dto.billing_address?.country || dto.pais || '',
      codigoPostal: dto.billing_address?.postal_code || dto.codigo_postal || '',
    };
    const ubicacionDesdeDireccion = dto.direccion?.trim();
    const direccionClienteCompleta = [
      `${direccionCliente.calle} ${direccionCliente.numero}`.trim(),
      direccionCliente.ciudad,
      direccionCliente.region,
      direccionCliente.pais,
      direccionCliente.codigoPostal,
    ]
      .filter(Boolean)
      .join(', ');
    const clienteUbicacion =
      ubicacionDesdeDireccion || direccionClienteCompleta;
    const direccionLink = this.normalizarDireccionLink(dto);

    const pedido = this.pedidoRepo.create({
      ...(propietario ? { consumidor_hash: propietario } : {}),
      cliente_cuit: dto.cliente_cuit,
      cliente_nombre: dto.cliente_nombre,
      cliente_mail: dto.email,
      external_id: externalId,
      erp_camino: erpCamino,
      stock_reserva_id:
        reservas.find((reserva) => reserva.reservaId)?.reservaId ?? null,
      total: totalCalculado,
      costo_envio: costoEnvioCalculado,
      distancia_envio:
        dto.tipo_envio === 'shipping' ? (dto.distancia_envio ?? null) : null,
      provincia_envio:
        dto.tipo_envio === 'shipping'
          ? this.obtenerProvinciaEnvio(dto) || null
          : null,
      departamento_envio:
        dto.tipo_envio === 'shipping'
          ? this.obtenerDepartamentoEnvio(dto) || null
          : null,
      delivery_config_id: cotizacionEnvio?.deliveryConfigId ?? null,
      descuento_cupon: descuentoCupon || undefined,
      codigo_cupon: dto.codigo_cupon ?? undefined,
      delivery_method: dto.tipo_envio,
      cliente_ubicacion: clienteUbicacion,
      cliente_direccion: direccionClienteCompleta || null,
      cliente_direccion_link: direccionLink,
      observaciones_direccion: dto.observaciones || undefined,
      telefono: dto.telefono || undefined,
      estado: 'PENDIENTE',
      productos: productosValidados,
      metodo_pago: metodoPago,
      factura_tipo: facturaTipo,
      factura_iva_porcentaje: facturaTipo ? FACTURA_IVA_PORCENTAJE : null,
      factura_iva_importe: facturaIvaImporte,
    });

    let pedidoGuardado: Pedido;
    try {
      if (contacto?.actualizacion) {
        await erp.actualizarContactoCheckout(
          contacto.actualizacion,
        );
      }
      pedidoGuardado = await this.pedidoRepo.save(pedido);
    } catch (error) {
      try {
        await erp.liberar(
          reservasRealizadas.map((reservado) => ({
            item: reservado.nombre,
            cantidad: reservado.cantidad,
            deposito: reservado.deposito_reserva ?? undefined,
          })),
          pedido.stock_reserva_id ?? undefined,
          'Fallo al guardar el pedido',
        );
      } catch (rollbackError) {
        this.logger.error(
          `Error liberando reservas luego de fallar el guardado del pedido: ${
            rollbackError instanceof Error
              ? rollbackError.message
              : String(rollbackError)
          }`,
        );
      }
      throw error;
    }

    this.registrarStockAlCrearPedido(pedidoGuardado.external_id, reservas);

    // Para transferencias, generar comprobante pendiente sin cobro
    if (pedidoGuardado.metodo_pago === 'transfer') {
      try {
        const comp =
          await erp.crearComprobante(pedidoGuardado);
        await this.registrarStockObservado(
          erp,
          externalId,
          reservas,
          'DESPUES_COMPROBANTE',
          { tipo: comp.tipo, numero: comp.comprobante },
        );
        pedidoGuardado.comprobante_tipo = comp.tipo;
        pedidoGuardado.comprobante_numero = comp.comprobante;
        await this.pedidoRepo.save(pedidoGuardado);
      } catch (err) {
        try {
          await erp.liberar(
            reservasRealizadas.map((producto) => ({
              item: producto.nombre,
              cantidad: producto.cantidad,
              deposito: producto.deposito_reserva ?? undefined,
            })),
            pedidoGuardado.stock_reserva_id ?? undefined,
            'Fallo al generar el comprobante',
          );
        } catch (e) {
          console.error('Error liberando reservas por fallo del comprobante:');
        }
        pedidoGuardado.estado = 'CANCELADO';
        pedidoGuardado.motivo_cancelacion = 'Fallo al generar el comprobante';
        await this.pedidoRepo.save(pedidoGuardado);
        throw err;
      }

      try {
        await this.notificarTransferenciaPendiente(pedidoGuardado);
      } catch (e) {
        console.error('mail transferencia pendiente');
      }

      // WhatsApp desactivado temporalmente. Reactivar si se quiere volver a notificar por este canal.
      // try {
      //   const msg = this.whatsappService.formatearMensajeTransferenciaPendiente(pedidoGuardado);
      //   await this.whatsappService.enviarMensaje(msg);
      // } catch (e) {
      //   console.error('whatsapp transferencia pendiente', e);
      // }

      try {
        const msg =
          this.whatsappService.formatearMensajeTransferenciaPendiente(
            pedidoGuardado,
          );
        await this.telegramService.enviarMensaje(msg);
      } catch (e) {
        console.error('telegram transferencia pendiente');
      }

      const callbackUrl = `https://shop.wetech.ar/checkout/callback?payment_id=${externalId}`;
      await this.guardarDireccionLinkClienteDesdePedido(
        erp,
        dto,
        direccionLink,
        clienteUbicacion,
      );
      return {
        pedido: this.respuestaPedidoCheckout(pedidoGuardado, dto, erp),
        naveUrl: callbackUrl,
      };
    }

    // Para pagos online, continuar con Nave
    try {
      const naveUrl = await this.generarIntencionDePago({
        ...dto,
        total: totalCalculado,
        costo_envio: costoEnvioCalculado,
        descuento_cupon: descuentoCupon,
        metodo_pago: metodoPago,
        productos: productosValidados.map((producto) => ({
          nombre: producto.nombre,
          cantidad: producto.cantidad,
          precio_unitario: producto.precio_unitario,
          subtotal: Number(producto.subtotal),
          ajuste_porcentaje: producto.ajuste_porcentaje ?? undefined,
        })),
        external_id: externalId,
      });
      await this.guardarDireccionLinkClienteDesdePedido(
        erp,
        dto,
        direccionLink,
        clienteUbicacion,
      );
      return {
        pedido: this.respuestaPedidoCheckout(pedidoGuardado, dto, erp),
        naveUrl,
      };
    } catch (err) {
      // Rollback: liberar stock y marcar pedido como cancelado
      try {
        await erp.liberar(
          productosValidados.map((producto) => ({
            item: producto.nombre,
            cantidad: producto.cantidad,
            deposito: producto.deposito_reserva ?? undefined,
          })),
          pedidoGuardado.stock_reserva_id ?? undefined,
          'Fallo al generar la intencion de pago',
        );
      } catch (e) {
        console.error('Error liberando reservas por fallo de Nave:');
      }
      pedidoGuardado.estado = 'CANCELADO';
      pedidoGuardado.motivo_cancelacion =
        'Fallo al generar la intencion de pago';
      await this.pedidoRepo.save(pedidoGuardado);
      throw err;
    }
  }

  // 💳 Generar intención de pago (nueva API)
  private respuestaPedidoCheckout(
    pedido: Pedido,
    dto: CreatePedidoDto,
    erp: NgErpOperations,
  ): Pedido {
    if (!dto.contacto) return pedido;
    const oculto = erp.ocultarContactoCheckout(
      pedido.cliente_mail,
      pedido.telefono ?? null,
    );
    return {
      ...pedido,
      cliente_mail: dto.contacto.email?.usarExistente
        ? (oculto.email ?? '***')
        : pedido.cliente_mail,
      telefono: dto.contacto.telefono?.usarExistente
        ? (oculto.telefono ?? '****')
        : pedido.telefono,
    };
  }

  private normalizarDireccionLink(dto: CreatePedidoDto): string | null {
    const link = dto.direccion_link ?? dto.direccionLink;
    if (!link) return null;

    const trimmed = link.trim();
    return trimmed === '' ? null : trimmed;
  }

  private async guardarDireccionLinkClienteDesdePedido(
    erp: NgErpOperations,
    dto: CreatePedidoDto,
    direccionLink: string | null,
    direccionTexto: string,
  ): Promise<void> {
    if (dto.tipo_envio !== 'shipping' || !direccionLink) {
      return;
    }

    try {
      await erp.saveDireccionLink(dto.cliente_cuit, {
        link: direccionLink,
        direccionTexto,
        etiqueta: 'checkout',
      });
    } catch (error) {
      this.logger.warn(
        'No se pudo guardar el link de direccion del cliente',
      );
    }
  }

  async generarIntencionDePago(
    dto: CreatePedidoDto & {
      external_id: string;
      total: number;
      productos: Array<
        CreatePedidoDto['productos'][number] & {
          precio_unitario: number;
          subtotal: number;
        }
      >;
    },
  ): Promise<string> {
    exigirComprasHabilitadas();
    const token = await this.obtenerTokenDeNave();

    const pos_id = this.configService.get<string>('NAVE_POS_ID');
    const paymentUrl = this.configService.get<string>('NAVE_PAYMENT_URL');
    const callbackBase = this.configService.get<string>('CALLBACK_URL');

    console.log('💳 Generando intención de pago...');
    console.log('POS ID:');
    console.log('Payment URL:');

    if (!pos_id || !paymentUrl) {
      throw new InternalServerErrorException(
        'Faltan variables de entorno para Nave',
      );
    }

    // 🔧 Limpiar y validar DNI
    const rawCuit = dto.cliente_cuit.replace(/\D/g, ''); // Solo números
    const docNumber =
      rawCuit.length === 11 ? rawCuit.slice(2, -1) : rawCuit.slice(0, 8);

    console.log('📋 CUIT original:');
    console.log('📋 DNI extraído:');

    // 🔧 Validar billing_address y usar valores por defecto si están vacíos
    const billingAddress = {
      street_1: dto.billing_address?.street || 'N/A',
      street_2: dto.billing_address?.number || 'N/A',
      city: dto.billing_address?.city || 'N/A',
      region: dto.billing_address?.region || dto.region || 'N/A',
      country: dto.billing_address?.country || dto.pais || 'AR',
      zipcode: dto.billing_address?.postal_code || dto.codigo_postal || '0000',
    };

    console.log('📍 Billing address procesado:');

    const body = {
      external_payment_id: dto.external_id,
      seller: { pos_id },
      transactions: [
        {
          amount: { currency: 'ARS', value: dto.total.toFixed(2) },
          products: dto.productos.map((p) => ({
            name: p.nombre,
            description: p.nombre,
            quantity: p.cantidad,
            unit_price: {
              currency: 'ARS',
              value: Number(p.precio_unitario).toFixed(2),
            },
          })),
        },
      ],
      buyer: {
        doc_type: 'DNI',
        doc_number: docNumber,
        name: dto.cliente_nombre,
        user_email: dto.email,
        user_id: docNumber, // ÚLTIMO AGREGADO
        billing_address: billingAddress,
      },
      additional_info: {
        callback_url: `${callbackBase}?order_id=${dto.external_id}`,
      },
      duration_time: 3000,
    };

    console.log('📦 Body completo a enviar:');

    let response: Response;
    try {
      response = await fetch(paymentUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      console.log('📡 Respuesta de Nave (intención de pago):');
    } catch (error: any) {
      console.error('❌ Error de red al conectar con Nave:');
      throw new HttpException(
        {
          code: 'ERR_NAVE_UNAVAILABLE',
          message: 'El servicio de pagos está con problemas. Vuelve más tarde.',
          retryable: false,
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    let result: any;
    try {
      result = await response.json();
      console.log('📦 Respuesta completa de Nave:');
    } catch {
      console.error('❌ Respuesta no es JSON válido');
      throw new HttpException(
        {
          code: 'ERR_NAVE_INVALID_RESPONSE',
          message:
            'El servicio de pagos no respondió correctamente. Vuelve más tarde.',
          retryable: false,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }

    if (!response.ok) {
      console.error('❌ Error de Nave:');

      throw new HttpException(
        {
          code: 'ERR_NAVE_BAD_RESPONSE',
          message: 'No pudimos procesar el pago. Intenta nuevamente.',
          retryable: true,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }

    const url = result?.redirect_to || result?.checkout_url;
    if (!url) {
      console.error('❌ No se encontró URL de redirección en:');
      throw new HttpException(
        {
          code: 'ERR_NAVE_NO_URL',
          message: 'No pudimos generar el enlace de pago. Intenta nuevamente.',
          retryable: true,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }

    console.log('✅ URL de pago generada exitosamente');
    return url;
  }

  // 🔐 Obtener token Nave (nuevo endpoint)
  async obtenerTokenDeNave(): Promise<string> {
    const url = this.configService.get<string>('NAVE_AUTH_URL');
    const client_id = this.configService.get<string>('CLIENT_ID');
    const client_secret = this.configService.get<string>('CLIENT_SECRET');
    const audience = this.configService.get<string>('NAVE_AUDIENCE');

    if (!url || !client_id || !client_secret || !audience) {
      throw new InternalServerErrorException(
        'Faltan variables de entorno para la autenticación de Nave',
      );
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id, client_secret, audience }),
      });
      console.log('📡 Respuesta de Nave Auth:');
    } catch (error: any) {
      console.error('❌ Error de red al autenticar:');
      throw new HttpException(
        {
          code: 'ERR_NAVE_AUTH_UNAVAILABLE',
          message:
            'El servicio de autenticación de pagos está con problemas. Vuelve más tarde.',
          retryable: false,
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    let data: any;
    try {
      data = await response.json();
    } catch {
      throw new HttpException(
        {
          code: 'ERR_NAVE_AUTH_INVALID_RESPONSE',
          message:
            'Autenticación de pagos no respondió correctamente. Vuelve más tarde.',
          retryable: false,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }

    if (!response.ok || !data.access_token) {
      throw new HttpException(
        {
          code: 'ERR_NAVE_AUTH_FAILED',
          message: 'No pudimos autenticarte para el pago. Intenta nuevamente.',
          retryable: true,
          details: data,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }

    return data.access_token;
  }

  // 🔔 Procesar notificación (nuevo flujo)
  async procesarNotificacionDeNave(data: any) {
    const { external_payment_id } = data;
    const payment_check_url = this.validarUrlVerificacionNave(
      data?.payment_check_url,
    );
    const token = await this.obtenerTokenDeNave();

    const pedido = await this.pedidoRepo.findOne({
      where: { external_id: external_payment_id },
      relations: ['productos'],
    });

    if (escriturasErpBloqueadas() && (!pedido || pedido.erp_camino === 'NG')) {
      return this.conservarPagoDuranteCorte(payment_check_url, token, external_payment_id, pedido);
    }

    // ✅ VALIDACIÓN: Si no existe el pedido, rechazar la notificación
    if (!pedido) {
      console.error('Pedido: evento de procesamiento');
      throw new NotFoundException(
        `Pedido ${external_payment_id} no encontrado. Posiblemente fue creado en otro ambiente.`,
      );
    }

    console.log('Pedido encontrado para notificación:');

    // 🚫 Bloquear webhooks para pagos por transferencia
    if (pedido.metodo_pago === 'transfer') {
      console.warn('Pedido: evento de procesamiento');
      return {
        message: `Pedido ${pedido.external_id} es de tipo transferencia y no se procesa por webhook`,
        estado: pedido.estado,
      };
    }

    // Idempotencia: si ya fue procesado, no repetir
    const esWg = pedido.erp_camino === 'WG';
    if (!esWg && pedido.estado !== 'PENDIENTE' && pedido.estado !== 'CANCELADO') {
      console.log('Pedido: evento de procesamiento');
      return {
        message: `Pedido ya procesado con estado: ${pedido.estado}`,
        estado: pedido.estado,
      };
    }

    const erp = esWg ? null : this.erpResolver.resolver(pedido.erp_camino);

    // Consultar estado real del pago en Nave
    const resp = await fetch(payment_check_url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'User-Agent': 'axios', // ✅ Header requerido por Nave
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    });
    if (esWg && !resp.ok) {
      throw new HttpException('Nave no confirmó la verificación del pago', HttpStatus.BAD_GATEWAY);
    }
    if (!esWg) console.log('📡 Verificando estado de pago en Nave...');
    const contentType = resp.headers.get('content-type') || '';
    let pago: any = null;
    if (contentType.includes('application/json')) {
      try {
        pago = await resp.json();
      } catch (error: any) {
        console.error('❌ Error parseando JSON de verificación de pago:');
        throw new HttpException(
          {
            code: 'ERR_NAVE_PAYMENT_CHECK_INVALID_JSON',
            message:
              'La verificación del pago no respondió correctamente. Intenta nuevamente.',
            retryable: true,
          },
          HttpStatus.BAD_GATEWAY,
        );
      }
    } else {
      const raw = await resp.text();
      console.error('❌ Verificación de pago no retornó JSON:');
      throw new HttpException(
        {
          code: 'ERR_NAVE_PAYMENT_CHECK_NOT_JSON',
          message:
            'La verificación del pago no respondió correctamente. Intenta nuevamente.',
          retryable: true,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
    const payment = pago?.payment ?? pago;
    const estado = payment?.status?.name ?? 'PENDING';
    if (!erp) {
      if (estado === 'APPROVED') {
        if (payment.external_payment_id != null && payment.external_payment_id !== pedido.external_id) {
          throw new ConflictException('El pago verificado corresponde a otro pedido');
        }
        await this.wgOutbox.registrarPago(pedido.id, mapearPagoNaveWg(pago, pedido.external_id));
      }
      return { message: 'Notificación WG procesada', estado: pedido.estado };
    }
    console.log('Estado de pago Nave obtenido:');

    let stockAprobacionParaLog: StockConfirmado[] = [];

    switch (estado) {
      case 'APPROVED': {
        let cobroNave;
        try {
          cobroNave = mapNavePaymentToCobroInput(pago);
        } catch (error) {
          this.logger.error(
            `Pago Nave aprobado sin medio soportado: ${JSON.stringify({
              payment_id: payment?.id,
              payment_code: payment?.payment_code,
              external_payment_id:
                payment?.external_payment_id ?? external_payment_id,
              payment_method_type: payment?.payment_method?.type,
              card_type: payment?.payment_method?.card_type,
              card_brand: payment?.payment_method?.card_brand,
              mapping_error:
                error instanceof Error ? error.message : String(error),
            })}`,
          );
          throw new HttpException(
            {
              code: 'ERR_NAVE_UNSUPPORTED_PAYMENT_METHOD',
              message: 'El medio de pago aprobado por Nave requiere revision.',
              retryable: true,
            },
            HttpStatus.BAD_GATEWAY,
          );
        }

        let stockConfirmado: StockConfirmado[] = [];
        let reservaReactivada = false;

        try {
          if (pedido.estado === 'CANCELADO') {
            console.log('Pedido: evento de procesamiento');
            const nuevasReservas = await erp.crearPedido(
              pedido.productos.map((producto) => ({
                item: producto.nombre,
                cantidad: producto.cantidad,
              })),
              {
                externalId: pedido.external_id,
                reservaId: pedido.stock_reserva_id ?? undefined,
              },
            );
            nuevasReservas.forEach((reserva, index) => {
              pedido.productos[index].deposito_reserva = reserva.deposito;
            });
            pedido.stock_reserva_id =
              nuevasReservas.find((reserva) => reserva.reservaId)?.reservaId ??
              pedido.stock_reserva_id;
            reservaReactivada = true;
          }

          pedido.estado = 'APROBADO';
          pedido.aprobado = new Date();

          stockConfirmado = await erp.confirmarStockLote(
            pedido.productos.map((producto) => ({
              item: producto.nombre,
              cantidad: producto.cantidad,
              deposito: producto.deposito_reserva ?? undefined,
            })),
            pedido.stock_reserva_id ?? undefined,
          );
          stockAprobacionParaLog = stockConfirmado;

          let comprobanteCreado: { tipo: string; comprobante: string };

          try {
            const comp =
              await erp.crearComprobante(pedido);
            comprobanteCreado = {
              tipo: comp.tipo,
              comprobante: comp.comprobante,
            };
            pedido.comprobante_tipo = comp.tipo;
            pedido.comprobante_numero = comp.comprobante;
            console.log('Pedido: evento de procesamiento');
          } catch (err) {
            console.error('Pedido: evento de procesamiento');
            throw err; // crítico => reintento Nave
          }

          try {
            await erp.registrarCobro(
              comprobanteCreado.tipo,
              comprobanteCreado.comprobante,
              { ...cobroNave, puntoVenta: '00001' },
            );
            console.log('Pedido: evento de procesamiento');
          } catch (err) {
            console.error('Pedido: evento de procesamiento');
            throw err; // crítico => reintento Nave
          }
        } catch (err) {
          // El webhook sera reintentado. La existencia ya se desconto al
          // reservar; solo se restaura el compromiso confirmado.
          if (stockConfirmado.length) {
            try {
              await erp.restaurarStockConfirmadoLote(
                stockConfirmado,
                pedido.stock_reserva_id ?? undefined,
              );
            } catch (rollbackError) {
              console.error('Error restaurando compromisos confirmados:');
            }
          }
          if (reservaReactivada) {
            try {
              await erp.liberar(
                pedido.productos.map((producto) => ({
                  item: producto.nombre,
                  cantidad: producto.cantidad,
                  deposito: producto.deposito_reserva ?? undefined,
                })),
                pedido.stock_reserva_id ?? undefined,
                'Fallo al reactivar una reserva cancelada',
              );
            } catch (rollbackError) {
              console.error('Error liberando la reserva reactivada:');
            }
          }
          throw err;
        }

        // No críticos
        try {
          await this.notificarSecretaria(pedido);
        } catch (e) {
          console.error('mail');
        }
        // WhatsApp desactivado temporalmente. Reactivar si se quiere volver a notificar por este canal.
        // try {
        //   const msg = this.whatsappService.formatearMensajePedido(pedido);
        //   await this.whatsappService.enviarMensaje(msg);
        // } catch (e) { console.error('whatsapp', e); }

        try {
          const msg = this.whatsappService.formatearMensajePedido(pedido);
          await this.telegramService.enviarMensaje(msg);
        } catch (e) {
          console.error('telegram');
        }

        if (pedido.delivery_method === 'shipping') {
          // WhatsApp delivery desactivado temporalmente. Reactivar si se quiere volver a notificar por este canal.
          // try {
          //   const msg = this.whatsappService.formatearMensajeParaDelivery(pedido);
          //   const phone = this.configService.get<string>('DELIVERY_WHATSAPP_PHONE');
          //   const apiKey = this.configService.get<string>('DELIVERY_WHATSAPP_API_KEY');
          //   if (phone && apiKey) await this.whatsappService.enviarMensaje(msg, phone, apiKey);
          // } catch (e) { console.error('delivery whatsapp', e); }

          try {
            await this.enviarPedidoADeliveryTelegram(pedido);
          } catch (e) {
            console.error('delivery telegram');
          }
        }

        break;
      }

      case 'REJECTED':
      case 'CANCELLED':
      case 'REFUNDED':
        if (pedido.estado === 'CANCELADO') {
          break;
        }
        pedido.estado = 'CANCELADO';
        pedido.motivo_cancelacion = `Pago ${estado.toLowerCase()}`;
        await erp.liberar(
          pedido.productos.map((producto) => ({
            item: producto.nombre,
            cantidad: producto.cantidad,
            deposito: producto.deposito_reserva ?? undefined,
          })),
          pedido.stock_reserva_id ?? undefined,
          `Pago ${estado.toLowerCase()}`,
        );
        await this.eliminarComprobanteSiExiste(pedido, erp);
        try {
          await this.notificarCancelacionCliente(
            pedido,
            'Pago rechazado o cancelado',
          );
        } catch (e) {
          console.error('mail cancelacion cliente');
        }
        break;

      default:
        console.log('Pedido: evento de procesamiento');
        break;
    }

    await this.pedidoRepo.save(pedido);

    if (pedido.estado === 'APROBADO') {
      this.registrarStockAlAprobarPedido(
        pedido.external_id,
        stockAprobacionParaLog,
        'NAVE',
      );
      await this.registrarUsoCuponSiCorresponde(pedido);
    }

    return {
      message: `Pedido ${pedido.external_id} procesado correctamente`,
      estado: pedido.estado,
    };
  }

  private async conservarPagoDuranteCorte(url: string, token: string, externalId: string, pedido: Pedido | null) {
    let raw: unknown;
    try {
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'axios', Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok || !resp.headers.get('content-type')?.includes('application/json')) throw new Error();
      raw = await resp.json();
    } catch {
      throw new HttpException({ code: 'ERR_NAVE_PAYMENT_CHECK_UNAVAILABLE',
        message: 'NAVE no confirmó la verificación del pago.', retryable: true }, HttpStatus.BAD_GATEWAY);
    }
    const estado = estadoVerificadoNave(raw);
    const pago = (raw as any)?.payment ?? raw;
    if (estado === 'APPROVED') {
      // La identidad confirmada tiene prioridad sobre una referencia del webhook.
      // Si falta, se conserva como evidencia incompleta, nunca como aprobación.
      const referencia = typeof pago.external_payment_id === 'string' && pago.external_payment_id
        ? pago.external_payment_id : externalId;
      await this.wgOutbox.registrarPagoEnRevision(referencia, mapearPagoNaveWg(raw, referencia));
    }
    return {
      message: estado === 'APPROVED' ? 'Pago conservado para revisión durante el corte' : 'Estado de pago verificado sin acreditar un cobro',
      estado: pedido?.estado ?? 'REQUIERE_ATENCION',
      estadoPago: estado === 'APPROVED' ? 'APPROVED_EN_REVISION' : estado,
    };
  }

  private validarUrlVerificacionNave(value: unknown): string {
    if (typeof value !== 'string' || !value.trim()) {
      throw new BadRequestException('payment_check_url es obligatorio');
    }

    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new BadRequestException('payment_check_url no es una URL valida');
    }

    const hostsConfigurados = this.configService.get<string>(
      'NAVE_PAYMENT_CHECK_ALLOWED_HOSTS',
    );
    const hostsPermitidos = new Set(
      (hostsConfigurados ?? 'api.ranty.io,api-sandbox.ranty.io')
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    );

    if (
      url.protocol !== 'https:' ||
      !hostsPermitidos.has(url.hostname.toLowerCase())
    ) {
      throw new BadRequestException(
        'payment_check_url no pertenece a un host permitido de Nave',
      );
    }

    return url.toString();
  }

  async encontrarPorExternalId(externalId: string): Promise<Pedido | null> {
    return this.pedidoRepo.findOne({
      where: { external_id: externalId },
      relations: ['productos'],
    });
  }

  async encontrarPropio(externalId: string, propietario: string): Promise<Pedido | null> {
    if (!/^[a-f0-9]{64}$/.test(propietario ?? '')) return null;
    return this.pedidoRepo.findOne({
      where: { external_id: externalId, consumidor_hash: propietario },
      relations: ['productos'],
    });
  }

  async listarParaDashboard(query: GetPedidosDashboardDto): Promise<{
    items: Pedido[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = this.normalizePage(query.page);
    const limit = this.normalizeLimit(query.limit);
    const offset = (page - 1) * limit;

    const qb = this.pedidoRepo.createQueryBuilder('pedido');

    if (query.estado) {
      if (
        ![
          'PENDIENTE',
          'APROBADO',
          'APROBADO_MANUAL',
          'CANCELADO',
          'CANCELADO_MANUAL',
          'ERROR_STOCK',
        ].includes(query.estado)
      ) {
        throw new BadRequestException('Estado inválido');
      }
      qb.andWhere('pedido.estado = :estado', { estado: query.estado });
    }

    if (query.metodo_pago) {
      if (!['online', 'transfer'].includes(query.metodo_pago)) {
        throw new BadRequestException('Método de pago inválido');
      }
      qb.andWhere('pedido.metodo_pago = :metodoPago', {
        metodoPago: query.metodo_pago,
      });
    }

    if (query.delivery_method) {
      if (!['pickup', 'shipping'].includes(query.delivery_method)) {
        throw new BadRequestException('Tipo de envío inválido');
      }
      qb.andWhere('pedido.delivery_method = :deliveryMethod', {
        deliveryMethod: query.delivery_method,
      });
    }

    const fromDate = this.parseDateStart(query.from);
    const toDate = this.parseDateEnd(query.to);

    if (fromDate) {
      qb.andWhere('pedido.creado >= :fromDate', { fromDate });
    }

    if (toDate) {
      qb.andWhere('pedido.creado <= :toDate', { toDate });
    }

    const search = query.q?.trim();
    if (search) {
      qb.andWhere(
        new Brackets((subQb) => {
          subQb
            .where('pedido.cliente_nombre LIKE :search', {
              search: `%${search}%`,
            })
            .orWhere('pedido.cliente_cuit LIKE :search', {
              search: `%${search}%`,
            })
            .orWhere('pedido.external_id LIKE :search', {
              search: `%${search}%`,
            });
        }),
      );
    }

    qb.orderBy('pedido.creado', 'DESC').skip(offset).take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
    };
  }

  async cancelarPedidoPendiente(
    externalId: string,
    motivo = 'Pedido cancelado por administracion',
  ): Promise<Pedido> {
    exigirEscrituraErp();
    motivo = this.normalizarMotivoCancelacion(
      motivo,
      'Pedido cancelado por administracion',
    );
    const pedido = await this.pedidoRepo.findOne({
      where: { external_id: externalId },
      relations: ['productos'],
    });

    if (!pedido) {
      throw new NotFoundException(`Pedido ${externalId} no encontrado`);
    }

    if (
      pedido.estado !== 'PENDIENTE' &&
      pedido.estado !== 'ERROR_STOCK' &&
      pedido.estado !== 'REQUIERE_ATENCION'
    ) {
      throw new ConflictException(
        `Pedido ${externalId} no puede cancelarse (estado: ${pedido.estado})`,
      );
    }

    const erp = this.erpResolver.resolver(pedido.erp_camino);
    const solicitudesStock = pedido.productos.map((producto) => ({
      item: producto.nombre,
      cantidad: producto.cantidad,
      deposito: producto.deposito_reserva ?? undefined,
    }));

    await erp.liberar(
      solicitudesStock,
      pedido.stock_reserva_id ?? undefined,
      motivo,
    );

    pedido.estado = 'CANCELADO';
    pedido.motivo_cancelacion = motivo;
    await this.eliminarComprobanteSiExiste(pedido, erp);
    const pedidoCancelado = await this.pedidoRepo.save(pedido);

    try {
      await this.notificarCancelacionCliente(pedidoCancelado, motivo);
    } catch (e) {
      console.error('mail cancelacion cliente');
    }

    return pedidoCancelado;
  }

  /**
   * Cierra una transferencia abierta cuyo comprobante fue eliminado en
   * gestion. Libera solo el comprometido y nunca toca el comprobante que hoy
   * ocupe ese numero.
   */
  async marcarComprobanteEliminado(externalId: string): Promise<Pedido> {
    exigirEscrituraErp();
    let pedido!: Pedido;
    let marcado = false;

    await this.pedidoRepo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(Pedido);
      const encontrado = await repo.findOne({
        where: { external_id: externalId },
        relations: ['productos'],
        lock: { mode: 'pessimistic_write' },
      });
      if (!encontrado) {
        throw new NotFoundException(`Pedido ${externalId} no encontrado`);
      }
      pedido = encontrado;
      if (pedido.estado === 'COMPROBANTE_ELIMINADO') return;
      if (
        pedido.metodo_pago !== 'transfer' ||
        !['PENDIENTE', 'ERROR_STOCK', 'REQUIERE_ATENCION'].includes(
          pedido.estado,
        )
      ) {
        throw new ConflictException(
          `Pedido ${externalId} no admite marcar el comprobante como eliminado (estado: ${pedido.estado})`,
        );
      }

      const motivo =
        `Comprobante ${pedido.comprobante_tipo ?? ''} ${pedido.comprobante_numero ?? ''} eliminado en el sistema de gestion`
          .replace(/\s+/g, ' ')
          .slice(0, 255);
      await this.erpResolver.resolver(pedido.erp_camino).liberar(
        pedido.productos.map((producto) => ({
          item: producto.nombre,
          cantidad: producto.cantidad,
          deposito: producto.deposito_reserva ?? undefined,
        })),
        pedido.stock_reserva_id ?? undefined,
        motivo,
      );
      pedido.estado = 'COMPROBANTE_ELIMINADO';
      pedido.motivo_cancelacion = motivo;
      pedido = await repo.save(pedido);
      marcado = true;
    });

    if (marcado) {
      this.logger.warn(
        `[${externalId}] Marcado COMPROBANTE_ELIMINADO: ${pedido.motivo_cancelacion}; comprometido liberado`,
      );
    }
    return pedido;
  }

  private normalizarMotivoCancelacion(
    motivo: unknown,
    predeterminado: string,
  ): string {
    if (motivo == null) return predeterminado;
    if (typeof motivo !== 'string' || [...motivo.trim()].length > 255) {
      throw new BadRequestException(
        'El motivo debe ser un texto de hasta 255 caracteres',
      );
    }
    return motivo.trim() || predeterminado;
  }

  async recuperarPedido(
    externalId: string,
    estado: 'PENDIENTE' | 'APROBADO',
  ): Promise<Pedido> {
    exigirEscrituraErp();
    if (estado !== 'PENDIENTE' && estado !== 'APROBADO') {
      throw new BadRequestException('El estado debe ser PENDIENTE o APROBADO');
    }

    let pedido!: Pedido;
    let erp!: NgErpOperations;
    let stockConfirmado: StockConfirmado[] = [];
    let reservaReactivada = false;
    let reservasDelIntento: Array<{
      item: string;
      cantidad: number;
      deposito: string;
    }> = [];
    let compensacionIntentada = false;
    const solicitudesStock = () =>
      pedido.productos.map((producto) => ({
        item: producto.nombre,
        cantidad: producto.cantidad,
        deposito: producto.deposito_reserva ?? undefined,
      }));
    const compensar = async () => {
      compensacionIntentada = true;
      if (stockConfirmado.length) {
        await erp.restaurarStockConfirmadoLote(
          stockConfirmado,
          pedido.stock_reserva_id ?? undefined,
        );
      }
      if (reservaReactivada) {
        await erp.liberar(
          reservasDelIntento,
          pedido.stock_reserva_id ?? undefined,
          'Fallo al recuperar el pedido',
        );
      }
    };

    try {
      await this.pedidoRepo.manager.transaction(async (manager) => {
        const repo = manager.getRepository(Pedido);
        const encontrado = await repo.findOne({
          where: { external_id: externalId },
          relations: ['productos'],
          lock: { mode: 'pessimistic_write' },
        });
        if (!encontrado)
          throw new NotFoundException(`Pedido ${externalId} no encontrado`);
        pedido = encontrado;
        erp = this.erpResolver.resolver(pedido.erp_camino);
        if (
          pedido.estado !== 'CANCELADO' &&
          pedido.estado !== 'CANCELADO_MANUAL'
        ) {
          throw new ConflictException(
            `Pedido ${externalId} no esta cancelado (estado: ${pedido.estado})`,
          );
        }
        if (!pedido.productos?.length) {
          throw new ConflictException(
            `Pedido ${externalId} no tiene productos para recuperar`,
          );
        }

        let trazabilidad: Awaited<
          ReturnType<NgErpOperations['obtenerTrazabilidadReserva']>
        > | null = null;
        try {
          trazabilidad =
            await erp.obtenerTrazabilidadReserva(externalId);
        } catch (error) {
          if (!(error instanceof NotFoundException)) throw error;
        }
        if (
          !trazabilidad &&
          (pedido.estado === 'CANCELADO_MANUAL' || pedido.stock_reserva_id)
        ) {
          throw new ConflictException(
            'El pedido requiere revision manual: no tiene trazabilidad de stock',
          );
        }
        if (trazabilidad) {
          const productos = pedido.productos
            .map((p) => JSON.stringify([p.nombre, Number(p.cantidad)]))
            .sort();
          const items = trazabilidad.items
            .map((p) => JSON.stringify([p.item, Number(p.cantidad)]))
            .sort();
          if (JSON.stringify(productos) !== JSON.stringify(items)) {
            throw new ConflictException(
              'La reserva no coincide con los productos del pedido',
            );
          }
        }
        const reservaConfirmada = trazabilidad?.reserva.estado === 'CONFIRMADA';
        if (reservaConfirmada && estado === 'PENDIENTE') {
          throw new ConflictException(
            'El stock ya esta confirmado; solo se puede recuperar a APROBADO',
          );
        }

        try {
          if (reservaConfirmada) {
            pedido.stock_reserva_id = trazabilidad!.reserva.id;
          } else {
            const reservas = await erp.crearPedido(
              pedido.productos.map((producto) => ({
                item: producto.nombre,
                cantidad: producto.cantidad,
              })),
              { externalId, reservaId: pedido.stock_reserva_id ?? undefined },
            );
            reservaReactivada = trazabilidad?.reserva.estado !== 'RESERVADA';
            reservasDelIntento = reservas;
            pedido.stock_reserva_id =
              reservas.find((reserva) => reserva.reservaId)?.reservaId ??
              pedido.stock_reserva_id;
            pedido.productos.forEach((producto, index) => {
              const reserva = reservas[index];
              if (
                !reserva ||
                reserva.item !== producto.nombre ||
                reserva.cantidad !== Number(producto.cantidad)
              ) {
                throw new ConflictException(
                  'La reserva no coincide con los productos del pedido',
                );
              }
              producto.deposito_reserva = reserva.deposito;
            });
          }

          if (estado === 'APROBADO' && !reservaConfirmada) {
            stockConfirmado = await erp.confirmarStockLote(
              solicitudesStock(),
              pedido.stock_reserva_id ?? undefined,
            );
          }
          if (estado === 'APROBADO' || pedido.metodo_pago === 'transfer') {
            const comp = await erp.crearComprobante(
              pedido,
              false,
            );
            pedido.comprobante_tipo = comp.tipo;
            pedido.comprobante_numero = comp.comprobante;
          }
          pedido.estado = estado;
          pedido.recuperado = new Date();
          pedido.aprobado = estado === 'APROBADO' ? new Date() : null;
          pedido = await repo.save(pedido);
        } catch (error) {
          await compensar();
          throw error;
        }
      });
    } catch (error) {
      // Las conexiones de pedidos y stock no comparten la confirmacion de la transaccion.
      if (
        !compensacionIntentada &&
        (reservaReactivada || stockConfirmado.length)
      ) {
        await compensar();
      }
      throw error;
    }

    if (estado === 'APROBADO') {
      this.registrarStockAlAprobarPedido(
        pedido.external_id,
        stockConfirmado,
        'RECUPERACION',
      );
      await this.registrarUsoCuponSiCorresponde(pedido);
      await this.notificarPedidoAprobado(pedido);
    }
    return pedido;
  }

  async notificarDeliveryPedidoErrorStock(externalId: string): Promise<Pedido> {
    const pedido = await this.pedidoRepo.findOne({
      where: { external_id: externalId },
      relations: ['productos'],
    });

    if (!pedido) {
      throw new NotFoundException(`Pedido ${externalId} no encontrado`);
    }

    if (pedido.estado !== 'ERROR_STOCK') {
      throw new ConflictException(
        `Pedido ${externalId} no tiene error de stock (estado: ${pedido.estado})`,
      );
    }

    if (pedido.delivery_method !== 'shipping') {
      throw new BadRequestException(
        `Pedido ${externalId} no es de tipo delivery`,
      );
    }

    await this.enviarPedidoADeliveryTelegram(pedido);

    return pedido;
  }

  /**
   * Marca administrativamente un pedido como aprobado. Este flujo modifica
   * solo la cabecera del pedido; no consulta ni mueve items o stock.
   */
  async aprobarManual(externalId: string): Promise<{
    pedido: Pedido;
    yaAprobado: boolean;
  }> {
    let pedido!: Pedido;
    let aprobacionNueva = false;

    await this.pedidoRepo.manager.transaction(async (manager) => {
      const pedidoRepo = manager.getRepository(Pedido);
      const pedidoEncontrado = await pedidoRepo.findOne({
        where: { external_id: externalId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!pedidoEncontrado) {
        throw new NotFoundException(`Pedido ${externalId} no encontrado`);
      }

      pedido = pedidoEncontrado;
      if (pedido.erp_camino === 'WG') throw new ConflictException('Los pedidos WG se resuelven en el sistema de gesti?n');

      if (pedido.estado === 'APROBADO_MANUAL') {
        return;
      }

      if (
        pedido.estado !== 'PENDIENTE' &&
        pedido.estado !== 'ERROR_STOCK' &&
        pedido.estado !== 'REQUIERE_ATENCION'
      ) {
        throw new ConflictException(
          `Pedido ${externalId} no puede aprobarse manualmente (estado: ${pedido.estado})`,
        );
      }

      pedido.estado = 'APROBADO_MANUAL';
      pedido.aprobado = new Date();
      pedido = await pedidoRepo.save(pedido);
      aprobacionNueva = true;
    });

    return { pedido, yaAprobado: !aprobacionNueva };
  }

  /**
   * Marca administrativamente un pedido como cancelado. Este flujo modifica
   * solo la cabecera del pedido; no consulta ni mueve items, stock o
   * comprobantes.
   */
  async cancelarManual(
    externalId: string,
    motivo?: string,
  ): Promise<{
    pedido: Pedido;
    yaCancelado: boolean;
  }> {
    motivo = this.normalizarMotivoCancelacion(
      motivo,
      'Pedido cancelado manualmente por administracion',
    );
    let pedido!: Pedido;
    let cancelacionNueva = false;

    await this.pedidoRepo.manager.transaction(async (manager) => {
      const pedidoRepo = manager.getRepository(Pedido);
      const pedidoEncontrado = await pedidoRepo.findOne({
        where: { external_id: externalId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!pedidoEncontrado) {
        throw new NotFoundException(`Pedido ${externalId} no encontrado`);
      }

      pedido = pedidoEncontrado;
      if (pedido.erp_camino === 'WG') throw new ConflictException('Los pedidos WG se resuelven en el sistema de gesti?n');

      if (pedido.estado === 'CANCELADO_MANUAL') {
        return;
      }

      if (pedido.estado === 'CANCELADO') {
        throw new ConflictException(
          `Pedido ${externalId} ya fue cancelado por el flujo normal`,
        );
      }

      pedido.estado = 'CANCELADO_MANUAL';
      pedido.motivo_cancelacion = motivo;
      pedido = await pedidoRepo.save(pedido);
      cancelacionNueva = true;
    });

    return { pedido, yaCancelado: !cancelacionNueva };
  }

  // 💳 Aprobar pedido por transferencia
  async aprobarTransferencia(
    externalId: string,
  ): Promise<{ pedido: Pedido; comprobante: any }> {
    exigirEscrituraErp();
    if (this.transferenciasEnAprobacion.has(externalId)) {
      throw new ConflictException(
        `Pedido ${externalId} ya se esta aprobando en esta instancia`,
      );
    }

    this.transferenciasEnAprobacion.add(externalId);

    let pedido!: Pedido;
    let comprobanteCreado!: { tipo: string; comprobante: string };
    let aprobacionNueva = false;
    let stockConfirmado: StockConfirmado[] = [];

    try {
      await this.pedidoRepo.manager.transaction(async (manager) => {
        const pedidoRepo = manager.getRepository(Pedido);
        const pedidoEncontrado = await pedidoRepo.findOne({
          where: { external_id: externalId },
          relations: ['productos'],
          lock: { mode: 'pessimistic_write' },
        });

        if (!pedidoEncontrado) {
          throw new NotFoundException(`Pedido ${externalId} no encontrado`);
        }

        pedido = pedidoEncontrado;

        if (pedido.metodo_pago !== 'transfer') {
          throw new BadRequestException(
            `Pedido ${externalId} no es de tipo transferencia`,
          );
        }

        if (pedido.estado === 'APROBADO') {
          if (!pedido.comprobante_tipo || !pedido.comprobante_numero) {
            throw new ConflictException(
              `Pedido ${externalId} esta aprobado pero no tiene comprobante asociado`,
            );
          }

          comprobanteCreado = {
            tipo: pedido.comprobante_tipo,
            comprobante: pedido.comprobante_numero,
          };
          return;
        }

        if (
          pedido.estado !== 'PENDIENTE' &&
          pedido.estado !== 'ERROR_STOCK' &&
          pedido.estado !== 'REQUIERE_ATENCION'
        ) {
          throw new ConflictException(
            `Pedido ${externalId} no puede aprobarse (estado: ${pedido.estado})`,
          );
        }

        if (!pedido.productos?.length) {
          throw new BadRequestException(
            `Pedido ${externalId} no tiene productos para confirmar`,
          );
        }

        if (!pedido.comprobante_tipo || !pedido.comprobante_numero) {
          throw new ConflictException(
            `Pedido ${externalId} no tiene comprobante asociado`,
          );
        }

        const erp = this.erpResolver.resolver(pedido.erp_camino);
        const tieneCobro = await erp.tieneCobroFacturaDelPedido(
          pedido.comprobante_tipo,
          pedido.comprobante_numero,
          pedido,
        );
        if (!tieneCobro) {
          throw new ConflictException(
            `Pedido ${externalId} no tiene un cobro valido asociado`,
          );
        }

        comprobanteCreado = {
          tipo: pedido.comprobante_tipo,
          comprobante: pedido.comprobante_numero,
        };

        // La API libera el compromiso; la existencia queda a cargo de gestion.
        stockConfirmado = await erp.confirmarStockLote(
          pedido.productos.map((producto) => ({
            item: producto.nombre,
            cantidad: producto.cantidad,
            deposito: producto.deposito_reserva ?? undefined,
          })),
          pedido.stock_reserva_id ?? undefined,
        );
        pedido.estado = 'APROBADO';
        pedido.aprobado = new Date();
        pedido = await pedidoRepo.save(pedido);
        aprobacionNueva = true;
      }).catch(async (error) => {
        const movimientosNuevos = stockConfirmado.filter((movimiento) => !movimiento.yaConfirmada);
        if (movimientosNuevos.length) {
          try {
            await this.erpResolver.resolver(pedido.erp_camino).restaurarStockConfirmadoLote(
              movimientosNuevos, pedido.stock_reserva_id ?? undefined,
            );
          } catch {
            this.logger.error('No se pudo compensar el compromiso de la transferencia ' + externalId);
          }
        }
        throw error;
      });

      if (!aprobacionNueva) {
        return { pedido, comprobante: comprobanteCreado };
      }

      await this.registrarUsoCuponSiCorresponde(pedido);
    } finally {
      this.transferenciasEnAprobacion.delete(externalId);
    }

    this.registrarStockAlAprobarPedido(externalId, stockConfirmado, 'TRANSFERENCIA');
    await this.notificarPedidoAprobado(pedido);
    return { pedido, comprobante: comprobanteCreado };
  }

  private async registrarStockObservado(
    erp: NgErpOperations,
    externalId: string,
    reservas: StockReservado[],
    etapa: 'DESPUES_RESERVA' | 'DESPUES_COMPROBANTE',
    comprobante?: { tipo: string; numero: string },
  ): Promise<void> {
    // Lecturas nuevas fuera de la transaccion de reserva. Son observaciones;
    // otros procesos pueden mover stock entre una etapa y la siguiente.
    const unicas = new Map<string, StockReservado>();
    for (const reserva of reservas) {
      if (reserva.item.startsWith('ENV')) continue;
      unicas.set(JSON.stringify([reserva.item, reserva.deposito]), reserva);
    }
    await Promise.all(
      [...unicas.values()].map(async (reserva) => {
        const contexto = {
          pedido: externalId,
          etapa,
          item: reserva.item,
          deposito: reserva.deposito,
          reserva_id: reserva.reservaId ?? null,
          comprobante: comprobante ?? null,
          lectura_iniciada_en: new Date().toISOString(),
        };
        try {
          const existencia = await erp.leerExistencia(
            reserva.item,
            reserva.deposito,
          );
          this.logger.log(
            `STOCK_PEDIDO_OBSERVADO ${JSON.stringify({
              ...contexto,
              lectura_finalizada_en: new Date().toISOString(),
              cantidad: existencia.cantidad,
              comprometido: existencia.comprometido,
            })}`,
          );
        } catch {
          // Un fallo de diagnostico no rechaza el pedido ni dispara liberaciones.
          this.logger.warn(
            `STOCK_PEDIDO_LECTURA_FALLIDA ${JSON.stringify(contexto)}`,
          );
        }
      }),
    );
  }

  private registrarStockAlCrearPedido(
    externalId: string,
    reservas: StockReservado[],
  ): void {
    this.logger.log(
      `STOCK_PEDIDO_CREADO ${JSON.stringify({
        pedido: externalId,
        productos: reservas.map((reserva) => ({
          item: reserva.item,
          deposito: reserva.deposito,
          cantidad_pedida: reserva.cantidad,
          stock_disponible_antes: reserva.stockDisponibleAntes ?? null,
          stock_disponible_despues: reserva.stockDisponibleDespues ?? null,
        })),
      })}`,
    );
  }

  private registrarStockAlAprobarPedido(
    externalId: string,
    confirmaciones: StockConfirmado[],
    origen: 'NAVE' | 'RECUPERACION' | 'TRANSFERENCIA',
  ): void {
    if (!confirmaciones.length) return;

    this.logger.log(
      `STOCK_PEDIDO_APROBADO ${JSON.stringify({
        pedido: externalId,
        origen,
        productos: confirmaciones.map((confirmacion) => ({
          item: confirmacion.item,
          deposito: confirmacion.depositoReserva,
          cantidad_pedida: confirmacion.cantidad,
          stock_disponible: confirmacion.stockDisponible ?? null,
          comprometido_antes: confirmacion.comprometidoAntes ?? null,
          comprometido_despues: confirmacion.comprometidoDespues ?? null,
        })),
      })}`,
    );
  }

  private async notificarPedidoAprobado(pedido: Pedido): Promise<void> {
    // Notificaciones no críticas
    try {
      await this.notificarSecretaria(pedido);
    } catch (e) {
      console.error('mail');
    }
    // WhatsApp desactivado temporalmente. Reactivar si se quiere volver a notificar por este canal.
    // try {
    //   const msg = this.whatsappService.formatearMensajePedido(pedido);
    //   await this.whatsappService.enviarMensaje(msg);
    // } catch (e) { console.error('whatsapp', e); }

    try {
      const msg = this.whatsappService.formatearMensajePedido(pedido);
      await this.telegramService.enviarMensaje(msg);
    } catch (e) {
      console.error('telegram');
    }

    if (pedido.delivery_method === 'shipping') {
      // WhatsApp delivery desactivado temporalmente. Reactivar si se quiere volver a notificar por este canal.
      // try {
      //   const msg = this.whatsappService.formatearMensajeParaDelivery(pedido);
      //   const phone = this.configService.get<string>('DELIVERY_WHATSAPP_PHONE');
      //   const apiKey = this.configService.get<string>('DELIVERY_WHATSAPP_API_KEY');
      //   if (phone && apiKey) await this.whatsappService.enviarMensaje(msg, phone, apiKey);
      // } catch (e) { console.error('delivery whatsapp', e); }

      try {
        await this.enviarPedidoADeliveryTelegram(pedido);
      } catch (e) {
        console.error('delivery telegram');
      }
    }
  }

  // ❌ Rechazar pedido por transferencia
  async rechazarTransferencia(
    externalId: string,
    motivo?: string,
  ): Promise<Pedido> {
    exigirEscrituraErp();
    const pedido = await this.pedidoRepo.findOne({
      where: { external_id: externalId },
    });

    if (!pedido) {
      throw new NotFoundException(`Pedido ${externalId} no encontrado`);
    }

    if (pedido.metodo_pago !== 'transfer') {
      throw new BadRequestException(
        `Pedido ${externalId} no es de tipo transferencia`,
      );
    }

    const cancelado = await this.cancelarPedidoPendiente(externalId, motivo);

    console.log('Pedido: evento de procesamiento');

    return cancelado;
  }

  private async eliminarComprobanteSiExiste(
    pedido: Pedido,
    erp: NgErpOperations,
  ): Promise<void> {
    if (!pedido.comprobante_tipo || !pedido.comprobante_numero) {
      return;
    }

    const tipo = pedido.comprobante_tipo;
    const comprobante = pedido.comprobante_numero;

    await erp.cancelar(
      tipo,
      comprobante,
      pedido,
    );

    pedido.comprobante_tipo = null;
    pedido.comprobante_numero = null;
  }

  private async registrarUsoCuponSiCorresponde(pedido: Pedido): Promise<void> {
    if (!pedido.codigo_cupon) {
      return;
    }

    try {
      await this.cuponService.usarCupon({
        cupon_id: pedido.codigo_cupon,
        cuit: pedido.cliente_cuit,
        pedido_id: pedido.id,
      });
    } catch (e) {
      console.error('Pedido: evento de procesamiento');
    }
  }

  private normalizePage(page?: number | string): number {
    const value = Number(page ?? 1);
    if (!Number.isFinite(value) || value < 1) {
      return 1;
    }
    return Math.floor(value);
  }

  private normalizeLimit(limit?: number | string): number {
    const value = Number(limit ?? 20);
    if (!Number.isFinite(value) || value < 1) {
      return 20;
    }
    return Math.min(Math.floor(value), 100);
  }

  private parseDateStart(value?: string): Date | undefined {
    if (!value) {
      return undefined;
    }
    const parsed = new Date(`${value}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  private parseDateEnd(value?: string): Date | undefined {
    if (!value) {
      return undefined;
    }
    const parsed = new Date(`${value}T23:59:59.999`);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  private redondear2(valor: number): number {
    return Math.round((Number(valor) + Number.EPSILON) * 100) / 100;
  }

  private redondearPrecio(valor: number): number {
    if (!Number.isFinite(valor)) {
      throw new BadRequestException('Importe monetario invalido');
    }

    return Number(Math.round(valor).toFixed(2));
  }

  private calcularIvaFacturaImporte(importe: number): number {
    return this.redondear2(importe * (FACTURA_IVA_PORCENTAJE / 100));
  }

  private normalizarFacturaTipo(
    facturaTipo?: CreatePedidoDto['factura_tipo'],
  ): 'A' | 'B' | null {
    return facturaTipo === 'A' || facturaTipo === 'B' ? facturaTipo : null;
  }

  private calcularCostoEnvioPedido(
    dto: CreatePedidoDto,
    pesoTotalKg: number,
  ): number {
    if (
      dto.tipo_envio === 'shipping' &&
      pesoTotalKg >= FREE_SHIPPING_MIN_WEIGHT_KG
    ) {
      return 0;
    }

    return this.redondearPrecio(Number(dto.costo_envio ?? 0));
  }

  private async resolverCotizacionEnvio(
    dto: CreatePedidoDto,
  ): Promise<DeliveryQuote | null> {
    if (dto.tipo_envio !== 'shipping' || dto.distancia_envio === undefined) {
      return null;
    }

    const distancia = Number(dto.distancia_envio);
    if (!Number.isFinite(distancia) || distancia < 0) {
      throw new BadRequestException(
        'distancia_envio debe ser un numero mayor o igual a cero',
      );
    }

    const cotizacion = await this.deliveryConfigService.cotizarEnvio(
      distancia,
      this.obtenerProvinciaEnvio(dto),
      this.obtenerDepartamentoEnvio(dto),
    );
    const productosVirtuales = dto.productos.filter((producto) =>
      producto.nombre.toUpperCase().startsWith('ENV'),
    );
    const productoCotizado = productosVirtuales.find(
      (producto) => producto.nombre === cotizacion.itemId,
    );

    if (
      productosVirtuales.length !== 1 ||
      !productoCotizado ||
      Number(productoCotizado.cantidad) !== 1
    ) {
      throw new BadRequestException({
        code: 'ERR_DELIVERY_QUOTE_MISMATCH',
        message:
          'El pedido debe incluir exactamente una unidad del item de envio cotizado.',
        expectedItem: cotizacion.itemId,
        receivedItems: productosVirtuales.map((producto) => ({
          item: producto.nombre,
          cantidad: producto.cantidad,
        })),
      });
    }

    return cotizacion;
  }

  private async enviarPedidoADeliveryTelegram(pedido: Pedido): Promise<void> {
    const mensaje = this.whatsappService.formatearMensajeParaDelivery(pedido);

    if (pedido.delivery_config_id != null) {
      const deliveryConfig = await this.deliveryConfigService.findOne(
        pedido.delivery_config_id,
      );
      await this.telegramService.enviarMensajeDeliveryGeneral(
        mensaje,
        deliveryConfig.telegram_chat_id ?? undefined,
      );
      return;
    }

    await this.telegramService.enviarMensajeDelivery(mensaje);
  }

  private obtenerProvinciaEnvio(dto: CreatePedidoDto): string {
    return (
      dto.provincia_envio ??
      dto.billing_address?.region ??
      dto.region ??
      ''
    ).trim();
  }

  private obtenerDepartamentoEnvio(dto: CreatePedidoDto): string {
    return (
      dto.departamento_envio ??
      dto.billing_address?.city ??
      dto.ciudad ??
      ''
    ).trim();
  }

  private esProductoEnvio(nombre?: string | null): boolean {
    return /^ENV-\d+K-GM-DELIVERY$/i.test(String(nombre ?? ''));
  }

  private esProductoEnvioPedido(
    nombre?: string | null,
    productoEnvioCotizadoId?: string,
  ): boolean {
    return (
      this.esProductoEnvio(nombre) ||
      (!!productoEnvioCotizadoId && nombre === productoEnvioCotizadoId)
    );
  }

  private derivarCategoriaProducto(
    grupo: string | null,
  ): CuponCategoriaAplicable {
    const normalized = grupo?.trim().toUpperCase();

    if (
      normalized &&
      (FILAMENT_CATEGORIES as readonly string[]).includes(normalized)
    ) {
      return 'filamento';
    }

    if (normalized === 'IMPRESORAS') {
      return 'impresora';
    }

    return 'repuesto';
  }

  private obtenerPorcentajeCuponAplicable(
    cuponResolucion: PedidoCuponResolucion,
    esProductoEnvio: boolean,
    categoriaProducto: CuponCategoriaAplicable,
  ): number {
    if (esProductoEnvio) {
      return 0;
    }

    if (
      cuponResolucion.categoriaAplicable &&
      cuponResolucion.categoriaAplicable !== categoriaProducto
    ) {
      return 0;
    }

    return cuponResolucion.porcentaje;
  }

  private obtenerCostoEnvioDesdeProductos(
    productos: PedidoItem[],
    productoEnvioCotizadoId?: string,
  ): number | null {
    const totalEnvio = productos
      .filter((producto) =>
        this.esProductoEnvioPedido(producto.nombre, productoEnvioCotizadoId),
      )
      .reduce((acc, producto) => acc + Number(producto.subtotal ?? 0), 0);

    return totalEnvio > 0 ? this.redondearPrecio(totalEnvio) : null;
  }

  private agregarPartesProducto(
    partes: PedidoProductoCalculado[],
    incluyeIva: boolean,
  ): PedidoProductoCalculado {
    if (partes.length === 1) return partes[0];
    const cantidad = partes.reduce((suma, parte) => suma + parte.cantidad, 0);
    const subtotal = partes.reduce((suma, parte) => suma + parte.subtotal, 0);
    const brutoFinal = partes.reduce(
      (suma, parte) =>
        suma +
        this.redondear2(parte.subtotal * (1 + FACTURA_IVA_PORCENTAJE / 100)),
      0,
    );
    return {
      ...partes[0],
      cantidad,
      subtotal,
      precio_unitario: this.redondearPrecio(subtotal / cantidad),
      ...(incluyeIva
        ? {
            subtotal_bruto: this.redondear2(
              partes.reduce(
                (suma, parte) => suma + (parte.subtotal_bruto ?? 0),
                0,
              ),
            ),
            precio_unitario_bruto: this.redondear2(brutoFinal / cantidad),
          }
        : {}),
      descuento_cupon_aplicado: partes.reduce(
        (suma, parte) => suma + parte.descuento_cupon_aplicado,
        0,
      ),
    };
  }

  private aplicarCombosMate(
    entradas: PedidoProductoPrecargado[],
    grupos: PedidoProductoCalculado[][],
    calcular: (
      entrada: PedidoProductoPrecargado,
      cantidad: number,
      combo?: number,
    ) => PedidoProductoCalculado,
  ): void {
    const componentes = (tipo: 'mate' | 'bombilla') =>
      entradas
        .map((entrada, indice) => ({ entrada, indice }))
        .filter(
          ({ entrada }) =>
            !entrada.esProductoEnvio &&
            getMateComboComponent(entrada.item) === tipo,
        );
    const mates = componentes('mate');
    const bombillas = componentes('bombilla');
    const cantidad = (filas: typeof mates) =>
      filas.reduce(
        (suma, { entrada }) => suma + Math.floor(entrada.producto.cantidad),
        0,
      );
    const pares = Math.min(cantidad(mates), cantidad(bombillas));
    if (!pares) return;

    const total = (filas: PedidoProductoCalculado[][]) =>
      filas.reduce(
        (suma, partes) =>
          suma + partes.reduce((importe, parte) => importe + parte.subtotal, 0),
        0,
      );
    let mejorTotal = total(grupos);
    let mejores = grupos;
    for (const porcentaje of [
      MATE_COMBO_DISCOUNTS.small,
      MATE_COMBO_DISCOUNTS.bulk,
    ]) {
      if (porcentaje === MATE_COMBO_DISCOUNTS.bulk && pares < 10) continue;
      const ordenar = (filas: typeof mates) =>
        [...filas].sort((a, b) => {
          const ahorro = ({ indice }: typeof a) => {
            const linea = grupos[indice][0];
            return (
              linea.precio_base_unitario *
              (porcentaje - (linea.ajuste_porcentaje ?? 0))
            );
          };
          return (
            ahorro(b) - ahorro(a) ||
            a.entrada.item.id.localeCompare(b.entrada.item.id) ||
            a.entrada.producto.cantidad - b.entrada.producto.cantidad
          );
        });
      const ahorroMinimo = (filas: typeof mates) =>
        Math.min(
          ...filas.map(({ indice }) => {
            const linea = grupos[indice][0];
            return (
              (linea.precio_base_unitario *
                (porcentaje - (linea.ajuste_porcentaje ?? 0))) /
              100
            );
          }),
        );
      const ahorroPorPar = ahorroMinimo(mates) + ahorroMinimo(bombillas);
      if (porcentaje === MATE_COMBO_DISCOUNTS.bulk && ahorroPorPar <= 0) continue;
      // Solo buscamos cerca del maximo: fuera de este margen el ahorro perdido
      // supera cualquier diferencia de redondeo de las lineas divididas.
      const margenRedondeo = Math.ceil(
        (4 * (mates.length + bombillas.length)) / ahorroPorPar,
      );
      const desde = Math.max(10, pares - margenRedondeo);
      const cantidades =
        porcentaje === MATE_COMBO_DISCOUNTS.small
          ? Array.from({ length: Math.min(9, pares) }, (_, i) => i + 1)
          : Array.from({ length: pares - desde + 1 }, (_, i) => pares - i);
      for (const numeroPares of cantidades) {
        const ordenados = ordenar(mates);
        const primero = grupos[ordenados[0].indice][0];
        const segundo = ordenados[1] ? grupos[ordenados[1].indice][0] : null;
        const maximoPrimero = Math.min(numeroPares, cantidad([ordenados[0]]));
        const minimoPrimero = Math.max(
          0,
          numeroPares - cantidad(ordenados.slice(1)),
        );
        const ahorroUnitario = (linea: PedidoProductoCalculado) =>
          (linea.precio_base_unitario *
            (porcentaje - (linea.ajuste_porcentaje ?? 0))) /
          100;
        const diferenciaAhorro = segundo
          ? ahorroUnitario(primero) - ahorroUnitario(segundo)
          : 0;
        // Con igual ahorro los redondeos se repiten cada 10000 unidades
        // (precios en pesos enteros y porcentajes con hasta dos decimales).
        const margenColor =
          diferenciaAhorro > 0
            ? Math.ceil(
                (4 * (mates.length + bombillas.length)) / diferenciaAhorro,
              )
            : 10000;
        const desdeColor = Math.max(minimoPrimero, maximoPrimero - margenColor);
        for (
          let usadosPrimero = maximoPrimero;
          usadosPrimero >= desdeColor;
          usadosPrimero--
        ) {
          const candidato = grupos.map((partes) => partes);
          const asignaciones = [
            { filas: [ordenados[0]], cantidad: usadosPrimero },
            {
              filas: ordenados.slice(1),
              cantidad: numeroPares - usadosPrimero,
            },
            { filas: bombillas, cantidad: numeroPares },
          ];
          for (const { filas, cantidad } of asignaciones) {
            let pendientes = cantidad;
            for (const { entrada, indice } of filas) {
              const usados = Math.min(
                pendientes,
                Math.floor(entrada.producto.cantidad),
              );
              if (!usados) continue;
              const sobrantes = entrada.producto.cantidad - usados;
              candidato[indice] = [calcular(entrada, usados, porcentaje)];
              if (sobrantes > 0)
                candidato[indice].push(calcular(entrada, sobrantes));
              pendientes -= usados;
            }
          }
          const importe = total(candidato);
          if (importe < mejorTotal) {
            mejorTotal = importe;
            mejores = candidato;
          }
        }
      }
    }
    grupos.splice(0, grupos.length, ...mejores);
  }

  private calcularProductoPedido(
    producto: CreatePedidoDto['productos'][number],
    item: ItemCheckoutERP,
    porcentajeCupon: number,
    metodoPago: PedidoMetodoPago,
    peso?: number,
    cantidadParaDescuento?: number,
    esProductoEnvio = false,
    incluyeIvaFactura = false,
    identidad: FilamentIdentity = { category: item.grupo },
    aplicaEnvioGratisPorPeso = false,
    porcentajeCombo?: number,
    permiteRecargoEnvioGratis = true,
  ): PedidoProductoCalculado {
    const cantidad = this.obtenerCantidadProducto(producto);
    const precioBaseUnitario = this.obtenerPrecioListaCotizado(
      item,
      incluyeIvaFactura ? 'MINORISTA CON IVA' : 'MINORISTA',
    );
    const pesoProducto =
      peso ?? parseProductWeightFromDescription(item.descripcion);
    const cantidadDescuentoProducto = cantidadParaDescuento ?? cantidad;
    // Los descuentos automaticos de producto solo corresponden a transferencias.
    const aplicaDescuentoProducto =
      !esProductoEnvio && metodoPago === 'transfer';
    const porcentajeCuponAplicable = esProductoEnvio ? 0 : porcentajeCupon;
    const descuentoProductoPorcentaje = aplicaDescuentoProducto
      ? isComplement(item)
        ? getComplementDiscountPercentage(item, cantidadDescuentoProducto)
        : this.parsearPorcentajeDescuento(
            getDiscountPercentageForFilament(
              identidad,
              cantidadDescuentoProducto,
              pesoProducto,
            ),
          )
      : 0;
    const descuentoPorcentaje =
      esProductoEnvio && aplicaEnvioGratisPorPeso
        ? 100
        : (porcentajeCombo ??
          Math.max(descuentoProductoPorcentaje, porcentajeCuponAplicable));
    const recargoRegistroEnvioGratis =
      esProductoEnvio &&
      aplicaEnvioGratisPorPeso &&
      permiteRecargoEnvioGratis &&
      this.esProductoEnvio(producto.nombre)
        ? FREE_SHIPPING_RECORDED_PRICE_SURCHARGE
        : 0;
    if (incluyeIvaFactura) {
      const subtotalBrutoCalculado = this.redondear2(
        precioBaseUnitario * cantidad * (1 + FACTURA_IVA_PORCENTAJE / 100),
      );
      const subtotalBruto = this.obtenerSubtotalBrutoFactura(
        producto,
        subtotalBrutoCalculado,
      );
      const subtotalFinalBrutoPrevio = this.redondear2(
        subtotalBruto * (1 - descuentoPorcentaje / 100),
      );
      const subtotal = this.redondearPrecio(
        subtotalFinalBrutoPrevio / (1 + FACTURA_IVA_PORCENTAJE / 100),
      );
      const ivaSubtotal = this.calcularIvaFacturaImporte(subtotal);
      const subtotalFinalBruto = this.redondear2(subtotal + ivaSubtotal);
      const precioUnitario =
        descuentoPorcentaje === 100
          ? this.redondearPrecio(
              precioBaseUnitario + recargoRegistroEnvioGratis,
            )
          : this.redondearPrecio(subtotal / cantidad);
      const precioUnitarioBruto =
        descuentoPorcentaje === 100
          ? this.redondear2(
              subtotalBruto / cantidad + recargoRegistroEnvioGratis,
            )
          : this.redondear2(subtotalFinalBruto / cantidad);
      const descuentoCuponAplicado =
        porcentajeCombo === undefined &&
        porcentajeCuponAplicable > descuentoProductoPorcentaje
          ? this.redondearPrecio(precioBaseUnitario * cantidad - subtotal)
          : 0;

      return {
        nombre: producto.nombre,
        cantidad,
        precio_base_unitario: precioBaseUnitario,
        precio_unitario: precioUnitario,
        subtotal,
        precio_unitario_bruto: precioUnitarioBruto,
        subtotal_bruto: subtotalBruto,
        ajuste_porcentaje: descuentoPorcentaje > 0 ? descuentoPorcentaje : null,
        descuento_cupon_aplicado: descuentoCuponAplicado,
      };
    }

    const subtotal = this.redondearPrecio(
      precioBaseUnitario * cantidad * (1 - descuentoPorcentaje / 100),
    );
    const precioUnitario =
      descuentoPorcentaje === 100
        ? this.redondearPrecio(precioBaseUnitario + recargoRegistroEnvioGratis)
        : this.redondearPrecio(subtotal / cantidad);
    const descuentoCuponAplicado =
      porcentajeCombo === undefined &&
      porcentajeCuponAplicable > descuentoProductoPorcentaje
        ? this.redondearPrecio(precioBaseUnitario * cantidad - subtotal)
        : 0;

    return {
      nombre: producto.nombre,
      cantidad,
      precio_base_unitario: precioBaseUnitario,
      precio_unitario: precioUnitario,
      subtotal,
      ajuste_porcentaje: descuentoPorcentaje > 0 ? descuentoPorcentaje : null,
      descuento_cupon_aplicado: descuentoCuponAplicado,
    };
  }

  private obtenerSubtotalBrutoFactura(
    producto: CreatePedidoDto['productos'][number],
    subtotalBrutoCalculado: number,
  ): number {
    const subtotalRecibido = Number(producto.subtotal);

    if (
      Number.isFinite(subtotalRecibido) &&
      Math.abs(subtotalRecibido - subtotalBrutoCalculado) <= 1
    ) {
      return this.redondear2(subtotalRecibido);
    }

    return subtotalBrutoCalculado;
  }

  private obtenerCantidadProducto(
    producto: CreatePedidoDto['productos'][number],
  ): number {
    const cantidad = Number(producto.cantidad ?? 0);

    if (!Number.isFinite(cantidad) || cantidad < 1) {
      throw new BadRequestException(
        `Producto '${producto.nombre}': cantidad debe ser un valor valido.`,
      );
    }

    return cantidad;
  }

  private parsearPorcentajeDescuento(porcentaje: string): number {
    const valor = Number(porcentaje.replace('%', ''));
    return Number.isFinite(valor) ? valor : 0;
  }

  /**
   * Marca + Material del ítem desde los Atributos nativos (propios o heredados del
   * padre GENERICO). Base confiable para la elegibilidad del descuento por cantidad,
   * en vez de parsear prefijos del id.
   */
  private obtenerPrecioListaCotizado(
    item: ItemCheckoutERP,
    lista: 'MINORISTA' | 'MINORISTA CON IVA',
  ): number {
    const precioLista = item.precios?.find(
      (precio) => precio.lista === lista,
    );

    if (!precioLista) {
      throw new NotFoundException(
        `Precio ${lista} no disponible para ${item.id}`,
      );
    }

    const precioVta = Number(precioLista.precioVta ?? 0);
    const isDolar = precioLista.moneda?.id === 'DOL';
    const cotizacion = isDolar ? Number(precioLista.moneda?.cotizacion) : 1;

    if (
      !Number.isFinite(precioVta) ||
      precioVta <= 0 ||
      !Number.isFinite(cotizacion) ||
      cotizacion <= 0
    ) {
      throw new BadRequestException(`Precio ${lista} invalido para ${item.id}`);
    }

    return this.redondearPrecio(precioVta * cotizacion);
  }

  private pedidoItemDesdeCalculo(
    producto: PedidoProductoCalculado,
    descripcion: string | null,
  ): PedidoItem {
    return {
      nombre: producto.nombre,
      descripcion,
      cantidad: producto.cantidad,
      precio_unitario: producto.precio_unitario,
      subtotal: producto.subtotal,
      ajuste_porcentaje: producto.ajuste_porcentaje,
      deposito_reserva: null,
    } as PedidoItem;
  }

  private obtenerDiferenciaProducto(
    producto: CreatePedidoDto['productos'][number],
    calculado: PedidoProductoCalculado,
    incluyeIvaFactura = false,
  ): PedidoProductoMismatch | null {
    const precioFueEnviado = producto.precio_unitario !== undefined;
    const subtotalFueEnviado = producto.subtotal !== undefined;
    const precioRecibido = precioFueEnviado
      ? Number(producto.precio_unitario)
      : undefined;
    const subtotalRecibido = subtotalFueEnviado
      ? Number(producto.subtotal)
      : undefined;
    const subtotalBruto = this.redondearPrecio(
      calculado.precio_base_unitario * calculado.cantidad,
    );
    const subtotalEsperado = incluyeIvaFactura
      ? (calculado.subtotal_bruto ?? calculado.subtotal)
      : calculado.subtotal;
    const precioUnitarioEsperado = incluyeIvaFactura
      ? (calculado.precio_unitario_bruto ?? calculado.precio_unitario)
      : calculado.precio_unitario;
    const subtotalBrutoEsperado = incluyeIvaFactura
      ? (calculado.subtotal_bruto ?? subtotalEsperado)
      : subtotalBruto;
    const esEnvioGratisConRecargo =
      calculado.ajuste_porcentaje === 100 &&
      this.montosIguales(
        calculado.precio_unitario,
        calculado.precio_base_unitario + FREE_SHIPPING_RECORDED_PRICE_SURCHARGE,
      );
    // El frontend puede seguir enviando el precio de lista original. El
    // backend agrega los $1000 al valor que guarda para registrar la
    // bonificacion, sin obligar al cliente a duplicar esa regla.
    const precioListaOriginalAceptado =
      esEnvioGratisConRecargo &&
      (this.montosIguales(
        precioRecibido,
        precioUnitarioEsperado - FREE_SHIPPING_RECORDED_PRICE_SURCHARGE,
      ) ||
        this.montosIguales(
          precioRecibido,
          this.redondearPrecio(
            precioUnitarioEsperado - FREE_SHIPPING_RECORDED_PRICE_SURCHARGE,
          ),
        ));

    const difierePrecio =
      precioFueEnviado &&
      !this.montosIguales(precioRecibido, precioUnitarioEsperado) &&
      !this.montosIguales(
        precioRecibido,
        this.redondearPrecio(precioUnitarioEsperado),
      ) &&
      !precioListaOriginalAceptado;
    const difiereSubtotal =
      subtotalFueEnviado &&
      !this.montosIguales(subtotalRecibido, subtotalEsperado) &&
      !this.montosIguales(subtotalRecibido, subtotalBrutoEsperado);

    if (!difierePrecio && !difiereSubtotal) {
      return null;
    }

    const expected: PedidoProductoMismatch['expected'] = {};
    const received: PedidoProductoMismatch['received'] = {};

    if (difierePrecio) {
      expected.precio_unitario = precioUnitarioEsperado;
      received.precio_unitario = precioRecibido;
    }

    if (difiereSubtotal) {
      expected.subtotal = subtotalEsperado;
      received.subtotal = subtotalRecibido;
    }

    return {
      nombre: producto.nombre,
      expected,
      received,
    };
  }

  private async resolverCuponPedido(
    codigoCupon: string | undefined,
    metodoPago: PedidoMetodoPago,
  ): Promise<PedidoCuponResolucion> {
    if (!codigoCupon) {
      return { porcentaje: 0, categoriaAplicable: null };
    }

    const descuento = await this.cuponService.resolverPorcentajePorModalidad(
      codigoCupon,
      metodoPago === 'transfer' ? 'CUENTA' : 'TARJETA',
    );

    const porcentaje = Number(descuento.porcentajeAplicado ?? 0);
    if (!Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100) {
      throw new BadRequestException(
        `Porcentaje de descuento invalido para el cupon ${codigoCupon}`,
      );
    }

    return {
      porcentaje,
      categoriaAplicable: descuento.categoriaAplicable ?? null,
    };
  }

  private async validarTotalesRecibidos(
    dto: CreatePedidoDto,
    calculado: {
      total: number;
      descuento_cupon: number;
      productos: PedidoProductoMismatch[];
      costo_envio: number;
      subtotal_sin_iva?: number;
      factura_iva_importe?: number | null;
    },
  ): Promise<void> {
    const diferencias: {
      expected: {
        total?: number;
        descuento_cupon?: number;
      };
      received: {
        total?: number;
        descuento_cupon?: number;
      };
      productos: PedidoProductoMismatch[];
    } = {
      expected: {},
      received: {},
      productos: calculado.productos,
    };

    if (
      dto.total !== undefined &&
      !this.montosIguales(Number(dto.total), calculado.total) &&
      !this.montosIguales(
        Number(dto.total),
        this.redondearPrecio(calculado.total),
      )
    ) {
      diferencias.expected.total = calculado.total;
      diferencias.received.total = Number(dto.total);
    }

    if (
      dto.descuento_cupon !== undefined &&
      !this.montosIguales(
        Number(dto.descuento_cupon),
        calculado.descuento_cupon,
      )
    ) {
      diferencias.expected.descuento_cupon = calculado.descuento_cupon;
      diferencias.received.descuento_cupon = Number(dto.descuento_cupon);
    }

    const tieneDiferencias =
      Object.keys(diferencias.expected).length > 0 ||
      diferencias.productos.length > 0;

    if (!tieneDiferencias) {
      return;
    }

    const logImportes = {
      code: 'ERR_ORDER_TOTAL_MISMATCH',
      cliente_nombre: dto.cliente_nombre,
      cliente_cuit: dto.cliente_cuit,
      cliente_mail: dto.email ?? dto.cliente_mail,
      telefono: dto.telefono ?? dto.mobile,
      metodo_pago: dto.metodo_pago ?? 'online',
      factura_tipo: dto.factura_tipo,
      factura_tipo_normalizado: this.normalizarFacturaTipo(dto.factura_tipo),
      codigo_cupon: dto.codigo_cupon,
      costo_envio: calculado.costo_envio,
      subtotal_sin_iva: calculado.subtotal_sin_iva,
      factura_iva_importe: calculado.factura_iva_importe,
      total_calculado: calculado.total,
      expected: diferencias.expected,
      received: diferencias.received,
      productos: diferencias.productos,
      productos_recibidos: dto.productos.map((producto) => ({
        nombre: producto.nombre,
        cantidad: producto.cantidad,
        precio_unitario: producto.precio_unitario,
        subtotal: producto.subtotal,
        ajuste_porcentaje: producto.ajuste_porcentaje,
      })),
    };

    this.logger.warn(
      logImportes,
      'Los importes recibidos no coinciden con el calculo del servidor.',
    );
    await this.enviarAlertaImportesNoCoinciden(logImportes);

    throw new BadRequestException({
      code: 'ERR_ORDER_TOTAL_MISMATCH',
      message:
        'Los importes recibidos no coinciden con el calculo del servidor.',
      expected: diferencias.expected,
      received: diferencias.received,
      productos: diferencias.productos,
    });
  }

  private async enviarAlertaImportesNoCoinciden(
    logImportes: Record<string, unknown>,
  ): Promise<void> {
    const logJson = JSON.stringify(logImportes, null, 2);
    const html = `
      <h2>Alerta: importes no coinciden</h2>
      <p>Se rechazo un pedido porque los importes recibidos no coinciden con el calculo del servidor.</p>
      <pre style="white-space: pre-wrap; font-family: monospace; background: #f5f5f5; padding: 12px; border: 1px solid #ddd;">${this.escapeHtml(logJson)}</pre>
    `;

    try {
      await this.mailerService.enviarCorreo(
        ALERTA_IMPORTES_EMAIL,
        'Alerta WeTech: importes no coinciden',
        html,
      );
    } catch (error) {
      this.logger.error(
        'No se pudo enviar alerta de importes no coincidentes',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  private montosIguales(
    recibido: number | undefined,
    esperado: number,
  ): boolean {
    if (!Number.isFinite(recibido) || !Number.isFinite(esperado)) {
      return false;
    }

    return Math.abs(Number(recibido) - esperado) <= 0.01;
  }

  private validarSubtotalProducto(
    producto: CreatePedidoDto['productos'][number],
  ): void {
    const cantidad = Number(producto.cantidad ?? 0);
    const precioUnitarioNeto = Number(producto.precio_unitario ?? 0);
    const subtotalBruto = this.redondear2(Number(producto.subtotal ?? 0));
    const ajustePorcentaje = Number(producto.ajuste_porcentaje ?? 0);

    if (
      !Number.isFinite(cantidad) ||
      !Number.isFinite(precioUnitarioNeto) ||
      !Number.isFinite(subtotalBruto)
    ) {
      throw new BadRequestException(
        `Producto '${producto.nombre}': cantidad, precio_unitario y subtotal deben ser valores numéricos válidos.`,
      );
    }

    const factorDescuento = 1 - Math.abs(ajustePorcentaje) / 100;
    if (factorDescuento <= 0) {
      throw new BadRequestException(
        `Producto '${producto.nombre}': ajuste_porcentaje debe ser menor a 100.`,
      );
    }

    const netoCalculado = this.redondear2(cantidad * precioUnitarioNeto);
    const netoEsperadoDesdeSubtotal = this.redondear2(
      subtotalBruto * factorDescuento,
    );
    const precisionPrecio = this.obtenerPrecisionDecimal(precioUnitarioNeto);
    const brutoUnitario = cantidad > 0 ? subtotalBruto / cantidad : 0;
    const netoUnitarioEsperado = this.redondearConPrecision(
      brutoUnitario * factorDescuento,
      precisionPrecio,
    );
    const netoEsperadoPorUnidad = this.redondear2(
      netoUnitarioEsperado * cantidad,
    );

    const tolerancia = 0.01;
    const coincideCalculoLinea =
      Math.abs(netoCalculado - netoEsperadoDesdeSubtotal) <= tolerancia;
    const coincideCalculoUnitario =
      Math.abs(netoCalculado - netoEsperadoPorUnidad) <= tolerancia;

    if (!coincideCalculoLinea && !coincideCalculoUnitario) {
      throw new BadRequestException(
        `Producto '${producto.nombre}': subtotal inconsistente con cantidad/precio_unitario/ajuste_porcentaje.`,
      );
    }
  }

  private obtenerPrecisionDecimal(valor: number): number {
    if (!Number.isFinite(valor)) {
      return 2;
    }

    const texto = valor.toString();
    const decimales = texto.includes('.') ? texto.split('.')[1].length : 0;
    return Math.min(decimales, 2);
  }

  private redondearConPrecision(valor: number, precision: number): number {
    const factor = 10 ** precision;
    return Math.round((valor + Number.EPSILON) * factor) / factor;
  }

  private buildProductosHtml(pedido: Pedido): string {
    return pedido.productos
      .map(
        (p) => `
      <table style="width: 100%; border-collapse: collapse;">
        <tbody>
          <tr style="vertical-align: top;">
            <td style="padding: 16px 8px 0 0; width: 100%;">
              <div>${p.nombre}</div>
              <div style="font-size: 14px; color: #888; padding-top: 4px;">Cantidad: ${p.cantidad}</div>
              <div style="font-size: 14px; color: #888; padding-top: 2px;">Unitario neto: $${Number(p.precio_unitario).toFixed(2)}</div>
            </td>
            <td style="padding: 16px 4px 0 0; white-space: nowrap; text-align: right;">
              <strong>$${Number(p.subtotal).toFixed(2)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    `,
      )
      .join('');
  }

  private async notificarTransferenciaPendiente(pedido: Pedido) {
    const secretariaEmail = this.configService.get<string>('SECRETARIA_EMAIL');
    const clienteEmail = pedido.cliente_mail;
    const productosHtml = this.buildProductosHtml(pedido);
    const callbackUrl = `https://shop.wetech.ar/checkout/callback?payment_id=${pedido.external_id}`;

    const datosTransferencia = `
      <div style="margin: 12px 0; padding: 12px; background-color: #f5f5f5; border-radius: 6px;">
        <div style="font-weight: 600; margin-bottom: 6px;">Te envio los datos de mi cuenta ICBC:</div>
        <div>Nombre: HELLO SRL</div>
        <div>CBU: 0150516002000111877146</div>
        <div>Alias: WEICBC</div>
      </div>
    `;

    const htmlCliente = `
<div style="font-family: system-ui, sans-serif, Arial; font-size: 14px; color: #333; padding: 14px 8px; background-color: #f5f5f5;">
  <div style="max-width: 600px; margin: auto; background-color: #fff;">
    <div style="border-top: 6px solid #458500; padding: 16px;">
      <a style="text-decoration: none; outline: none; margin-right: 8px; vertical-align: middle;" href="https://shop.wetech.ar" target="_blank" rel="noopener">
        <img src="https://shop.wetech.ar/assets/Logo%20WeTECH%20Negro%20PNG-CPBuO7yQ.png" width="103" height="41" alt="WeTECH Logo">
      </a>
      <span style="font-size: 16px; vertical-align: middle; border-left: 1px solid #333; padding-left: 8px;">
        <strong>Pedido recibido - Transferencia pendiente</strong>
      </span>
    </div>

    <div style="padding: 0 16px;">
      <p>Estimado/a <strong>${pedido.cliente_nombre}</strong>,<br>
      recibimos tu pedido y quedo pendiente de transferencia. Para completar el pago, realiza la transferencia a:</p>

      ${datosTransferencia}

      <div style="margin: 12px 0; font-size: 14px; color: #555;">
        <div><strong>Pedido:</strong> ${pedido.external_id}</div>
        <div><strong>Estado del pedido:</strong> <a href="${callbackUrl}" target="_blank" rel="noopener">Ver estado</a></div>
        <div><strong>CUIT:</strong> ${pedido.cliente_cuit}</div>
        <div><strong>Tipo de envio:</strong> ${pedido.delivery_method || 'pickup'}</div>
        <div><strong>Costo de envio:</strong> $${pedido.costo_envio != null ? Number(pedido.costo_envio).toFixed(2) : '0.00'}</div>
      </div>

      <div style="text-align: left; font-size: 14px; padding-bottom: 4px; border-bottom: 2px solid #333;">
        <strong>Detalles del Pedido</strong>
      </div>

      ${productosHtml}

      <div style="padding: 24px 0;">
        <div style="border-top: 2px solid #333;">&nbsp;</div>
      </div>
      <table style="border-collapse: collapse; width: 100%; text-align: right;">
        <tbody>
          <tr>
            <td style="width: 60%;">&nbsp;</td>
            <td style="border-top: 2px solid #333;">
              <strong style="white-space: nowrap;">Total del Pedido</strong>
            </td>
            <td style="padding: 16px 8px; border-top: 2px solid #333; white-space: nowrap;">
              <strong>$${pedido.total.toFixed(2)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <div style="max-width: 600px; margin: auto; padding: 12px; text-align: center;">
    <p style="color: #999; font-size: 12px;">
      Este correo fue enviado a ${pedido.cliente_mail}<br>
      Usted recibio este correo porque realizo un pedido en WeTECH
    </p>
  </div>
</div>
    `;

    if (clienteEmail) {
      await this.mailerService.enviarCorreo(
        clienteEmail,
        'Pedido recibido - Transferencia pendiente',
        htmlCliente,
      );
    } else {
      console.warn('Pedido: evento de procesamiento');
    }

    if (!secretariaEmail) {
      console.warn('Falta el email de secretaria');
      return;
    }

    const htmlSecretaria = `
<div style="font-family: system-ui, sans-serif, Arial; font-size: 14px; color: #333; padding: 14px 8px; background-color: #f5f5f5;">
  <div style="max-width: 600px; margin: auto; background-color: #fff;">
    <div style="border-top: 6px solid #458500; padding: 16px;">
      <a style="text-decoration: none; outline: none; margin-right: 8px; vertical-align: middle;" href="https://shop.wetech.ar" target="_blank" rel="noopener">
        <img src="https://shop.wetech.ar/assets/Logo%20WeTECH%20Negro%20PNG-CPBuO7yQ.png" width="103" height="41" alt="WeTECH Logo">
      </a>
      <span style="font-size: 16px; vertical-align: middle; border-left: 1px solid #333; padding-left: 8px;">
        <strong>Pedido recibido - Transferencia pendiente</strong>
      </span>
    </div>

    <div style="padding: 0 16px;">
      <p>Se recibio un pedido con metodo de pago por transferencia pendiente.</p>

      <div style="margin: 12px 0; font-size: 14px; color: #555;">
        <div><strong>Cliente:</strong> ${pedido.cliente_nombre}</div>
        <div><strong>Email:</strong> ${pedido.cliente_mail || 'No informado'}</div>
        <div><strong>CUIT:</strong> ${pedido.cliente_cuit}</div>
        <div><strong>Ubicacion:</strong> ${pedido.cliente_ubicacion || 'No especificada'}</div>
        <div><strong>Observaciones:</strong> ${pedido.observaciones_direccion || 'Ninguna'}</div>
        <div><strong>Pedido:</strong> ${pedido.external_id}</div>
        <div><strong>Estado del pedido:</strong> <a href="${callbackUrl}" target="_blank" rel="noopener">Ver estado</a></div>
        <div><strong>Tipo de envio:</strong> ${pedido.delivery_method || 'pickup'}</div>
        <div><strong>Costo de envio:</strong> $${pedido.costo_envio != null ? Number(pedido.costo_envio).toFixed(2) : '0.00'}</div>
      </div>

      <div style="text-align: left; font-size: 14px; padding-bottom: 4px; border-bottom: 2px solid #333;">
        <strong>Detalles del Pedido</strong>
      </div>

      ${productosHtml}

      <div style="padding: 24px 0;">
        <div style="border-top: 2px solid #333;">&nbsp;</div>
      </div>
      <table style="border-collapse: collapse; width: 100%; text-align: right;">
        <tbody>
          <tr>
            <td style="width: 60%;">&nbsp;</td>
            <td style="border-top: 2px solid #333;">
              <strong style="white-space: nowrap;">Total del Pedido</strong>
            </td>
            <td style="padding: 16px 8px; border-top: 2px solid #333; white-space: nowrap;">
              <strong>$${pedido.total.toFixed(2)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</div>
    `;

    await this.mailerService.enviarCorreo(
      secretariaEmail,
      'Pedido recibido - Transferencia pendiente',
      htmlSecretaria,
    );
  }

  private async notificarSecretaria(pedido: Pedido) {
    const secretariaEmail = this.configService.get<string>('SECRETARIA_EMAIL');
    const destinatarios = `${secretariaEmail}, ${pedido.cliente_mail}`;

    if (!secretariaEmail) {
      throw new InternalServerErrorException('Falta el email de secretaria');
    }

    // Lista de productos en HTML
    const productosHtml = this.buildProductosHtml(pedido);

    const htmlMensaje = `
<div style="font-family: system-ui, sans-serif, Arial; font-size: 14px; color: #333; padding: 14px 8px; background-color: #f5f5f5;">
  <div style="max-width: 600px; margin: auto; background-color: #fff;">
    <!-- Encabezado con logo -->
    <div style="border-top: 6px solid #458500; padding: 16px;">
      <a style="text-decoration: none; outline: none; margin-right: 8px; vertical-align: middle;" href="https://shop.wetech.ar" target="_blank" rel="noopener">
        <img src="https://shop.wetech.ar/assets/Logo%20WeTECH%20Negro%20PNG-CPBuO7yQ.png" width="103" height="41" alt="WeTECH Logo">
      </a>
      <span style="font-size: 16px; vertical-align: middle; border-left: 1px solid #333; padding-left: 8px;">
        <strong>Pedido Aprobado</strong>
      </span>
    </div>

    <!-- Contenido principal -->
    <div style="padding: 0 16px;">
      <p>Estimado/a <strong>${pedido.cliente_nombre}</strong>,<br>
      hemos recibido y aprobado su pedido. A continuación, los detalles:</p>

      <!-- Datos del cliente -->
      <div style="margin: 16px 0; font-size: 14px; color: #555;">
        <div><strong>Cliente:</strong> ${pedido.cliente_nombre}</div>
        <div><strong>CUIT:</strong> ${pedido.cliente_cuit}</div>
        <div><strong>Ubicación:</strong> ${pedido.cliente_ubicacion || 'No especificada'}</div>
        <div><strong>Observaciones:</strong> ${pedido.observaciones_direccion || 'Ninguna'}</div>
        <div><strong>Tipo de envío:</strong> ${pedido.delivery_method || 'pickup'}</div>
        <div><strong>Costo de envío:</strong> $${pedido.costo_envio != null ? Number(pedido.costo_envio).toFixed(2) : '0.00'}</div>
      </div>

      <!-- Productos -->
      <div style="text-align: left; font-size: 14px; padding-bottom: 4px; border-bottom: 2px solid #333;">
        <strong>Detalles del Pedido</strong>
      </div>

      ${productosHtml}

      <!-- Total -->
      <div style="padding: 24px 0;">
        <div style="border-top: 2px solid #333;">&nbsp;</div>
      </div>
      <table style="border-collapse: collapse; width: 100%; text-align: right;">
        <tbody>
          <tr>
            <td style="width: 60%;">&nbsp;</td>
            <td style="border-top: 2px solid #333;">
              <strong style="white-space: nowrap;">Total del Pedido</strong>
            </td>
            <td style="padding: 16px 8px; border-top: 2px solid #333; white-space: nowrap;">
              <strong>$${pedido.total.toFixed(2)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- Footer -->
  <div style="max-width: 600px; margin: auto; padding: 12px; text-align: center;">
    <p style="color: #999; font-size: 12px;">
      Este correo fue enviado a ${pedido.cliente_mail}<br>
      Usted recibió este correo porque realizó un pedido en WeTECH
    </p>
  </div>
</div>
    `;

    await this.mailerService.enviarCorreo(
      destinatarios,
      '📦 Pedido Aprobado en WeTech',
      htmlMensaje,
    );
  }

  private async notificarCancelacionCliente(pedido: Pedido, motivo: string) {
    const clienteEmail = pedido.cliente_mail;
    if (!clienteEmail) {
      console.warn('Pedido: evento de procesamiento');
      return;
    }

    const productosHtml = this.buildProductosHtml(pedido);

    const htmlCliente = `
<div style="font-family: system-ui, sans-serif, Arial; font-size: 14px; color: #333; padding: 14px 8px; background-color: #f5f5f5;">
  <div style="max-width: 600px; margin: auto; background-color: #fff;">
    <div style="border-top: 6px solid #cc0000; padding: 16px;">
      <a style="text-decoration: none; outline: none; margin-right: 8px; vertical-align: middle;" href="https://shop.wetech.ar" target="_blank" rel="noopener">
        <img src="https://shop.wetech.ar/assets/Logo%20WeTECH%20Negro%20PNG-CPBuO7yQ.png" width="103" height="41" alt="WeTECH Logo">
      </a>
      <span style="font-size: 16px; vertical-align: middle; border-left: 1px solid #333; padding-left: 8px;">
        <strong>Pedido cancelado</strong>
      </span>
    </div>

    <div style="padding: 0 16px;">
      <p>Estimado/a <strong>${pedido.cliente_nombre}</strong>,<br>
      te informamos que tu pedido fue cancelado.</p>

      <div style="margin: 12px 0; font-size: 14px; color: #555;">
        <div><strong>Pedido:</strong> ${pedido.external_id}</div>
        <div><strong>Motivo:</strong> ${this.escapeHtml(motivo)}</div>
        <div><strong>Estado:</strong> ${pedido.estado}</div>
      </div>

      <div style="text-align: left; font-size: 14px; padding-bottom: 4px; border-bottom: 2px solid #333;">
        <strong>Detalles del Pedido</strong>
      </div>

      ${productosHtml}

      <div style="padding: 24px 0;">
        <div style="border-top: 2px solid #333;">&nbsp;</div>
      </div>
      <table style="border-collapse: collapse; width: 100%; text-align: right;">
        <tbody>
          <tr>
            <td style="width: 60%;">&nbsp;</td>
            <td style="border-top: 2px solid #333;">
              <strong style="white-space: nowrap;">Total del Pedido</strong>
            </td>
            <td style="padding: 16px 8px; border-top: 2px solid #333; white-space: nowrap;">
              <strong>$${pedido.total.toFixed(2)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <div style="max-width: 600px; margin: auto; padding: 12px; text-align: center;">
    <p style="color: #999; font-size: 12px;">
      Este correo fue enviado a ${pedido.cliente_mail}<br>
      Si tenes dudas, comunicate con nuestro equipo.
    </p>
  </div>
</div>
    `;

    await this.mailerService.enviarCorreo(
      clienteEmail,
      'Pedido cancelado - WeTECH',
      htmlCliente,
    );
  }
}
