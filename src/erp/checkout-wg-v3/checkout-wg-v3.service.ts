import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { WgCatalogoService } from '../wg/wg-catalogo.service';
import { WgAtributosService } from '../wg/wg-atributos.service';
import type {
  WgCatalogoProducto,
  WgCatalogoVariante,
} from '../wg/wg-catalogo-publico';
import { BasMonedaService } from '../../bas-moneda/bas-moneda.service';
import { MapsService } from '../../maps/maps.service';
import { DeliveryConfigService } from '../../delivery-config/delivery-config.service';
import { CuponService } from '../../cupon/cupon.service';
import type { CuponCategoriaAplicable } from '../../cupon/entities/cupon.entity';
import {
  FILAMENT_CATEGORIES,
  getComplementDiscountPercentage,
  getComplementPresentation,
  getDiscountPercentageForFilament,
  getMateComboComponent,
  isComplement,
  isEligibleForQuantityDiscountByAttributes,
} from '../../pricing/discounts';
import {
  convertirPrecioAPesos4,
  decimalUnits,
  fingerprint,
  formatPrecioWg,
  moneyFromCents,
  normalizarSolicitudV3,
  precioConIvaPesos4,
  resolverPesoNeto,
  subtotalLineaCentavos,
} from './checkout-wg-v3.domain';
import { aplicarComboMate, type RenglonCombo } from './combo-mate';
import type {
  CotizacionWgV3,
  LineaCotizacionWgV3,
  RevalidacionCotizacionWgV3,
  SolicitudCotizacionWgV3,
} from './checkout-wg-v3.types';
import { DiscountShadowService } from '../../discount-rules/discount-shadow.service';

type StoredQuote = { owner: string; quote: CotizacionWgV3; expires: number };
type CatalogEntry = {
  product: WgCatalogoProducto;
  variant: WgCatalogoVariante;
};
type CartEntry = CatalogEntry & { cantidad: number; pesoMg: bigint | null };
const TTL_MS = 30_000;
const FREE_SHIPPING_MG = 10_000_000n;
const UN_KILO_MG = 1_000_000n;
const PRIMER_ESCALON_FILAMENTO = 5;

@Injectable()
export class CheckoutWgV3Service {
  private readonly logger = new Logger(CheckoutWgV3Service.name);
  private readonly quotes = new Map<string, StoredQuote>();
  constructor(
    private readonly catalog: WgCatalogoService,
    private readonly currencies: BasMonedaService,
    private readonly maps: MapsService,
    private readonly delivery: DeliveryConfigService,
    private readonly coupons: CuponService,
    private readonly attributes: WgAtributosService,
    private readonly discountShadow?: DiscountShadowService,
  ) {}

  async quote(
    raw: SolicitudCotizacionWgV3,
    owner: string,
  ): Promise<CotizacionWgV3> {
    const request = normalizarSolicitudV3(raw);
    if (!this.catalog.esWg())
      throw new ServiceUnavailableException({
        code: 'WG_CATALOGO_NO_ACTIVO',
        message:
          'La cotizacion WG solo esta disponible con lecturas WG activas.',
        retryable: false,
      });
    const products = (await this.catalog.leer()) as WgCatalogoProducto[];
    const entries = this.indexCatalog(products);
    const needsDollar = request.productos.some(
      ({ sku }) =>
        entries.get(sku)?.variant.comercialWg.precios.MINORISTA?.moneda ===
        'DOL',
    );
    const dollar = needsDollar ? await this.readDollarRate() : null;
    const coupon = await this.resolveCoupon(request);
    const automaticDiscounts =
      request.medio === 'transfer'
        ? await this.automaticDiscounts(request, entries)
        : new Map<string, string>();
    let totalWeight = 0n;
    let allWeightsKnown = true;
    const priced = request.productos.map(({ sku, cantidad }) => {
      const entry = entries.get(sku);
      if (!entry)
        this.block(
          'SKU_NO_COTIZABLE',
          `El SKU ${sku} no esta disponible en el catalogo WG vigente`,
        );
      const { product, variant } = entry;
      const item = variant.comercialWg;
      const retail = item.precios.MINORISTA;
      if (
        !item.visible ||
        item.esPadre ||
        item.discontinuado ||
        !variant.disponibilidadConfirmada ||
        item.disponibleWeb < cantidad ||
        !retail
      )
        this.block(
          'SKU_NO_COTIZABLE',
          `El SKU ${sku} no tiene precio o stock WG suficiente`,
        );
      const converted = convertirPrecioAPesos4(
        retail.precio,
        retail.moneda,
        dollar ?? undefined,
      );
      const alicuota =
        request.factura === 'X'
          ? '0.00'
          : this.readTaxRate(retail.fiscal?.alicuota, sku);
      const weight = this.netWeight(entry);
      if (weight.estado === 'determinado')
        totalWeight += weight.miligramos * BigInt(cantidad);
      else allWeightsKnown = false;
      const automatic = automaticDiscounts.get(sku) ?? '0.00';
      const couponPercent =
        coupon && this.couponApplies(coupon.category, product.grupo)
          ? coupon.percent
          : '0.00';
      const automatic2 = decimalUnits(automatic, 2, 'descuento automatico');
      const coupon2 = decimalUnits(couponPercent, 2, 'descuento cupon');
      const discount = coupon2 > automatic2 ? couponPercent : automatic;
      const discountSource =
        coupon2 > automatic2
          ? 'cupon'
          : automatic2 > 0n
            ? 'producto'
            : 'ninguno';
      const finalPrice4 = precioConIvaPesos4(
        converted.unidadesPesos4,
        alicuota,
      );
      const combo: RenglonCombo = {
        sku: variant.id,
        componente:
          request.medio === 'transfer'
            ? getMateComboComponent({
                id: variant.id.trim(),
                grupo: product.grupo,
              })
            : null,
        cantidad,
        descuento: discount,
        origen: discountSource,
        precioFinal4: finalPrice4,
      };
      const base = {
        sku: variant.id,
        descripcion: item.descripcion,
        monedaOrigen: converted.monedaOrigen,
        precioMinoristaOrigen: retail.precio,
        cotizacionDolar: converted.cotizacionDolar,
        precioUnitarioPesos: converted.precioUnitarioPesos,
        precioUnitarioFinalPesos: formatPrecioWg(finalPrice4),
        alicuota,
        pesoEstado:
          weight.estado === 'determinado'
            ? ('DETERMINADO' as const)
            : ('PESO_NO_DETERMINABLE' as const),
        pesoNetoUnitarioMiligramos:
          weight.estado === 'determinado' ? weight.miligramos.toString() : null,
      };
      return { combo, base };
    });
    // Un SKU puede ocupar dos renglones: unidades en combo y sobrantes.
    const lines: LineaCotizacionWgV3[] = aplicarComboMate(
      priced.map(({ combo }) => combo),
    ).flatMap((parts, index) =>
      parts.map(({ cantidad, descuento, origen }) => ({
        ...priced[index].base,
        cantidad,
        descuentoPorcentaje: descuento,
        descuentoOrigen: origen,
        subtotalCentavos: subtotalLineaCentavos(
          priced[index].combo.precioFinal4,
          cantidad,
          descuento,
        ).toString(),
      })),
    );
    const totalProducts = lines.reduce(
      (sum, line) => sum + BigInt(line.subtotalCentavos),
      0n,
    );
    const shipping = await this.resolveShipping(request, totalWeight);
    const total = totalProducts + shipping.costCents;
    const emitted = Date.now();
    const id = randomUUID();
    const requestHash = fingerprint(request);
    const quote: CotizacionWgV3 = {
      contrato: 'WG_COTIZACION_V1',
      version: 1,
      cotizacionId: id,
      huellaSolicitud: requestHash,
      emitidaEn: new Date(emitted).toISOString(),
      venceEn: new Date(emitted + TTL_MS).toISOString(),
      compraHabilitada: false,
      lista: 'MINORISTA',
      factura: request.factura,
      medio: request.medio,
      moneda: 'PES',
      lineas: lines,
      entrega: shipping.delivery,
      pesoTotalMiligramos: allWeightsKnown ? totalWeight.toString() : null,
      pesoConocidoMiligramos: totalWeight.toString(),
      envio: {
        tarifaBaseCentavos: shipping.baseCents.toString(),
        bonificacionCentavos: (
          shipping.baseCents - shipping.costCents
        ).toString(),
        costoCentavos: shipping.costCents.toString(),
        costo: moneyFromCents(shipping.costCents),
        gratuitoPorPeso: shipping.free,
      },
      subtotalProductosCentavos: totalProducts.toString(),
      totalCentavos: total.toString(),
      contratoWg: {
        items: lines.map((line) => ({
          item: line.sku,
          cantidad: line.cantidad,
          precio: line.precioUnitarioFinalPesos,
          ajuste: 0 - Number(line.descuentoPorcentaje),
        })),
        envio: { costo: moneyFromCents(shipping.costCents) },
      },
    };
    void this.recordDiscountShadow(request, priced, lines, entries, coupon);
    this.prune(emitted);
    this.quotes.set(id, { owner, quote, expires: emitted + TTL_MS });
    return quote;
  }

  private async recordDiscountShadow(
    request: SolicitudCotizacionWgV3,
    priced: Array<{
      combo: RenglonCombo;
      base: Omit<
        LineaCotizacionWgV3,
        | 'cantidad'
        | 'descuentoPorcentaje'
        | 'descuentoOrigen'
        | 'subtotalCentavos'
      >;
    }>,
    lines: LineaCotizacionWgV3[],
    entries: Map<string, CatalogEntry>,
    coupon: {
      percent: string;
      category: CuponCategoriaAplicable | null;
    } | null,
  ): Promise<void> {
    if (!this.discountShadow) return;
    try {
      const filamentEntries = request.productos
        .map(({ sku }) => entries.get(sku))
        .filter((entry): entry is CatalogEntry =>
          Boolean(entry && this.isFilament(entry)),
        );
      const identities = filamentEntries.length
        ? await this.attributes.leerIdentidades(
            filamentEntries.map(({ variant }) => ({
              id: variant.id,
              idPadre: variant.idPadre,
            })),
          )
        : new Map<string, { marca?: string; material?: string }>();
      await this.discountShadow.compare({
        source: 'WG_QUOTE',
        paymentMethod: request.medio,
        rounding: 'cents',
        products: request.productos.map(({ sku, cantidad }, index) => {
          const entry = entries.get(sku)!;
          const identity = identities.get(entry.variant.id);
          const weight = this.netWeight(entry);
          const productLines = lines.filter(
            (line) => line.sku === entry.variant.id,
          );
          return {
            key: `${index}:${entry.variant.id}`,
            sku: entry.variant.id,
            parentSku: entry.variant.idPadre,
            category: entry.product.grupo,
            attributes: {
              Marca: identity?.marca,
              Material: identity?.material,
            },
            netWeightGrams:
              weight.estado === 'determinado'
                ? Number(weight.miligramos) / 1000
                : null,
            quantity: cantidad,
            unitPrice: Number(priced[index].base.precioUnitarioFinalPesos),
            couponPercentage:
              coupon && this.couponApplies(coupon.category, entry.product.grupo)
                ? Number(coupon.percent)
                : 0,
            legacyParts: productLines.map((line) => ({
              quantity: line.cantidad,
              percentage: Number(line.descuentoPorcentaje),
              subtotal: Number(line.subtotalCentavos) / 100,
              origin: line.descuentoOrigen,
            })),
          };
        }),
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo preparar la evaluacion sombra: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async revalidate(body: RevalidacionCotizacionWgV3, owner: string) {
    const previous = this.quotes.get(body?.cotizacionId);
    if (!previous || previous.owner !== owner)
      throw new NotFoundException({
        code: 'COTIZACION_NO_DISPONIBLE',
        message: 'Cotizacion WG no disponible',
        retryable: false,
      });
    const current = await this.quote(body.solicitud, owner);
    const differences = this.differences(
      previous.quote,
      current,
      previous.expires <= Date.now(),
    );
    if (!differences.length) {
      this.quotes.delete(current.cotizacionId);
      return {
        contrato: 'WG_REVALIDACION_V1',
        vigente: true,
        diferencias: [],
        cotizacion: previous.quote,
        puedeCobrar: false,
      };
    }
    this.quotes.delete(previous.quote.cotizacionId);
    return {
      contrato: 'WG_REVALIDACION_V1',
      vigente: false,
      diferencias: differences,
      cotizacion: current,
      puedeCobrar: false,
    };
  }

  /**
   * Presupuesto aceptado, listo para congelar. Recotiza y responde 409 si vencio o
   * si cambio cualquier condicion; el error incluye el presupuesto nuevo.
   */
  async exigirVigente(
    body: RevalidacionCotizacionWgV3,
    owner: string,
  ): Promise<CotizacionWgV3> {
    const { vigente, diferencias, cotizacion } = await this.revalidate(
      body,
      owner,
    );
    if (!vigente) {
      const vencida = diferencias.every((d) => d === 'VENCIMIENTO');
      throw new ConflictException({
        code: vencida ? 'COTIZACION_VENCIDA' : 'COTIZACION_MODIFICADA',
        message: 'El presupuesto ya no es valido. Revisa el nuevo.',
        retryable: false,
        diferencias,
        cotizacion,
      });
    }
    return structuredClone(cotizacion);
  }

  private indexCatalog(
    products: WgCatalogoProducto[],
  ): Map<string, CatalogEntry> {
    const map = new Map<string, CatalogEntry>();
    for (const product of products)
      for (const variant of product.variantes) {
        const key = variant.id.trim();
        if (map.has(key))
          this.block(
            'CATALOGO_WG_INCONSISTENTE',
            `SKU WG duplicado: ${variant.id}`,
          );
        map.set(key, { product, variant });
      }
    return map;
  }

  private async readDollarRate(): Promise<string> {
    const rate = (await this.currencies.findOne('DOL')).cotizacion;
    if (!rate)
      this.block(
        'COTIZACION_DOL_NO_DISPONIBLE',
        'bas_moneda no tiene una cotizacion DOL valida',
      );
    return rate;
  }

  private readTaxRate(field: unknown, sku: string): string {
    const value = field as { estado?: string; valor?: unknown } | undefined;
    if (
      value?.estado !== 'valido' ||
      (typeof value.valor !== 'string' && typeof value.valor !== 'number')
    )
      this.block(
        'ALICUOTA_NO_DETERMINABLE',
        `El SKU ${sku} no tiene alicuota individual valida`,
      );
    const rate = String(value.valor);
    decimalUnits(rate, 2, 'alicuota');
    return rate.includes('.') ? rate : `${rate}.00`;
  }

  /**
   * Misma regla comercial de la tienda: las cantidades se suman por presentacion
   * en complementos y entre todos los filamentos elegibles de 1 kg del carrito.
   */
  private async automaticDiscounts(
    request: SolicitudCotizacionWgV3,
    entries: Map<string, CatalogEntry>,
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const complements = new Map<string, number>();
    const filaments: CartEntry[] = [];
    const complementOf = ({ product, variant }: CatalogEntry) => ({
      id: variant.id.trim(),
      idPadre: variant.idPadre,
      grupo: product.grupo,
    });
    for (const { sku, cantidad } of request.productos) {
      const entry = entries.get(sku);
      if (!entry) continue; // quote() lo rechaza como SKU_NO_COTIZABLE.
      const presentation = getComplementPresentation(complementOf(entry));
      if (presentation)
        complements.set(
          presentation,
          (complements.get(presentation) ?? 0) + cantidad,
        );
      if (this.isFilament(entry)) {
        const weight = this.netWeight(entry);
        filaments.push({
          ...entry,
          cantidad,
          pesoMg: weight.estado === 'determinado' ? weight.miligramos : null,
        });
      }
    }
    const eligible = await this.eligibleFilaments(filaments);
    const eligibleQuantity = filaments
      .filter(({ variant }) => eligible.has(variant.id))
      .reduce((sum, { cantidad }) => sum + cantidad, 0);
    for (const { sku } of request.productos) {
      const entry = entries.get(sku);
      if (!entry) continue;
      const complement = complementOf(entry);
      if (isComplement(complement)) {
        const quantity = complements.get(
          getComplementPresentation(complement)!,
        )!;
        result.set(
          sku,
          getComplementDiscountPercentage(complement, quantity).toFixed(2),
        );
      } else if (this.isFilament(entry)) {
        const identity = eligible.get(entry.variant.id);
        const percentage = getDiscountPercentageForFilament(
          { category: this.category(entry), ...identity },
          eligibleQuantity,
          identity ? 1 : undefined,
        );
        result.set(sku, Number(percentage.replace('%', '')).toFixed(2));
      }
    }
    return result;
  }

  /** Solo lee atributos cuando la cantidad puede alcanzar el primer escalon. */
  private async eligibleFilaments(
    filaments: CartEntry[],
  ): Promise<Map<string, { marca: string; material: string }>> {
    const eligible = new Map<string, { marca: string; material: string }>();
    const candidates = filaments.filter(
      ({ pesoMg }) => pesoMg === null || pesoMg === UN_KILO_MG,
    );
    if (
      candidates.reduce((sum, { cantidad }) => sum + cantidad, 0) <
      PRIMER_ESCALON_FILAMENTO
    )
      return eligible;
    const identities = await this.attributes
      .leerIdentidades(
        candidates.map(({ variant }) => ({
          id: variant.id,
          idPadre: variant.idPadre,
        })),
      )
      .catch(() => {
        throw new ServiceUnavailableException({
          code: 'ATRIBUTOS_NO_DISPONIBLES',
          message: 'No se pudieron leer Marca y Material. Intenta nuevamente.',
          retryable: true,
        });
      });
    for (const entry of candidates) {
      const { id } = entry.variant;
      const { marca, material } = identities.get(id) ?? {};
      if (!marca || !material)
        this.block(
          'DESCUENTO_NO_DETERMINABLE',
          `El SKU ${id} no tiene Marca y Material univocos para resolver su descuento por cantidad`,
        );
      const identity = { marca: marca, material: material };
      if (
        !isEligibleForQuantityDiscountByAttributes(
          { category: this.category(entry), ...identity },
          1,
        )
      )
        continue;
      if (entry.pesoMg === null)
        this.block(
          'DESCUENTO_NO_DETERMINABLE',
          `El SKU ${id} no tiene peso neto determinable para resolver su descuento por cantidad`,
        );
      eligible.set(id, identity);
    }
    return eligible;
  }

  private netWeight(entry: CatalogEntry) {
    return resolverPesoNeto(
      entry.variant.comercialWg.descripcion,
      this.isFilament(entry),
    );
  }
  private category({ product }: CatalogEntry): string {
    return (product.grupo ?? '').trim().toUpperCase();
  }
  private isFilament(entry: CatalogEntry): boolean {
    return (FILAMENT_CATEGORIES as readonly string[]).includes(
      this.category(entry),
    );
  }

  private async resolveCoupon(request: SolicitudCotizacionWgV3): Promise<{
    percent: string;
    category: CuponCategoriaAplicable | null;
  } | null> {
    if (!request.codigoCupon) return null;
    await this.coupons.validarUsoCupon({
      cupon_id: request.codigoCupon,
      cuit: request.documento.numero,
    });
    const result = await this.coupons.resolverPorcentajePorModalidad(
      request.codigoCupon,
      request.medio === 'transfer' ? 'CUENTA' : 'TARJETA',
    );
    if (
      !Number.isFinite(result.porcentajeAplicado) ||
      result.porcentajeAplicado < 0 ||
      result.porcentajeAplicado > 100
    )
      this.block('CUPON_INVALIDO', 'El cupon no tiene un porcentaje valido');
    return {
      percent: result.porcentajeAplicado.toFixed(2),
      category: result.categoriaAplicable,
    };
  }

  private couponApplies(
    category: CuponCategoriaAplicable | null,
    productGroup: string | null,
  ): boolean {
    if (!category) return true;
    const group = (productGroup ?? '').trim().toUpperCase();
    const derived =
      group === 'FILAMENTOS' || group === 'FILAMENTO 3D'
        ? 'filamento'
        : group === 'IMPRESORAS'
          ? 'impresora'
          : 'repuesto';
    return category === derived;
  }

  private async resolveShipping(
    request: SolicitudCotizacionWgV3,
    knownWeight: bigint,
  ) {
    if (request.entrega.modo === 'pickup')
      return { delivery: null, baseCents: 0n, costCents: 0n, free: false };
    const address = request.entrega.direccion;
    const route = await this.maps.getVerifiedDistanceToDestination(
      `${address.calle} ${address.sinNumero ? 's/n' : address.numero}`,
      address.localidad,
      {
        province: address.provincia,
        department: address.departamento,
        country: address.pais,
        postalCode: address.codigoPostal ?? undefined,
        pin: {
          latitud: Number(request.entrega.pin.latitud),
          longitud: Number(request.entrega.pin.longitud),
        },
      },
    );
    const meters = Number(
      (route as { raw?: { distance?: { value?: unknown } }; error?: string })
        .raw?.distance?.value,
    );
    if (!Number.isSafeInteger(meters) || meters < 0)
      this.block(
        'DISTANCIA_NO_VERIFICABLE',
        'El proveedor de mapas no devolvio metros verificables',
      );
    const km = Math.floor((meters + 500) / 1000);
    const quote = await this.delivery.cotizarEnvio(
      km,
      address.provincia,
      address.departamento,
    );
    if (quote.moneda && quote.moneda !== 'PES')
      this.block(
        'TARIFA_ENVIO_MONEDA_NO_ADMITIDA',
        'La tarifa de envio debe estar expresada en PES para V3',
      );
    const base = decimalUnits(quote.costoTotalExacto, 2, 'tarifa de envio');
    // Un peso desconocido aporta 0: nunca habilita gratuidad ni bloquea.
    const free = knownWeight >= FREE_SHIPPING_MG;
    const cost = free ? 0n : base;
    return {
      delivery: {
        revision: request.entrega.revision,
        direccion: address,
        textoConfirmable: String(
          (route as { destinationResolved?: unknown }).destinationResolved ??
            '',
        ).trim(),
        pin: request.entrega.pin,
        distanciaMetros: String(meters),
        kilometrosTarifarios: km,
      },
      baseCents: base,
      costCents: cost,
      free,
    };
  }

  private differences(
    oldQuote: CotizacionWgV3,
    current: CotizacionWgV3,
    expired: boolean,
  ): string[] {
    const result: string[] = [];
    if (expired) result.push('VENCIMIENTO');
    if (oldQuote.huellaSolicitud !== current.huellaSolicitud)
      result.push('SOLICITUD');
    if (
      oldQuote.subtotalProductosCentavos !== current.subtotalProductosCentavos
    )
      result.push('PRODUCTOS');
    if (oldQuote.envio.costoCentavos !== current.envio.costoCentavos)
      result.push('ENVIO');
    if (oldQuote.totalCentavos !== current.totalCentavos) result.push('TOTAL');
    if (fingerprint(oldQuote.lineas) !== fingerprint(current.lineas))
      result.push('CONDICIONES_COMERCIALES');
    if (fingerprint(oldQuote.entrega) !== fingerprint(current.entrega))
      result.push('RUTA');
    return [...new Set(result)];
  }

  private prune(now: number): void {
    for (const [id, stored] of this.quotes)
      if (stored.expires + TTL_MS < now) this.quotes.delete(id);
  }
  private block(code: string, message: string): never {
    throw new UnprocessableEntityException({ code, message, retryable: false });
  }
}
