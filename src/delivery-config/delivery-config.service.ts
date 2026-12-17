import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { CreateDeliveryConfigDto } from './dto/create-delivery-config.dto';
import { UpdateDeliveryConfigDto } from './dto/update-delivery-config.dto';
import { DeliveryConfig } from './entities/delivery-config.entity';
import {
  LecturasEnvioERP,
  type ItemEnvioERP,
} from '../erp/contracts/lecturas-envio-erp';
import { DeliveryConfigDepartamento } from './entities/delivery-config-departamento.entity';

export interface DeliveryQuote {
  itemId: string;
  descripcion: string | null;
  lista: 'MINORISTA';
  moneda: string | null;
  precioVta: number;
  costoTotal: number;
  /** Decimal autoritativo para consumidores que no pueden usar IEEE-754. */
  costoTotalExacto: string;
  origen: 'env' | 'delivery_config';
  deliveryConfigId: number | null;
}

interface DeliveryConfigMatch {
  config: DeliveryConfig;
  specificity: number;
}

const ENV_ITEM_PATTERN = /^ENV-(\d+)K-GM-DELIVERY$/i;

@Injectable()
export class DeliveryConfigService {
  constructor(
    @InjectRepository(DeliveryConfig, 'back')
    private readonly deliveryConfigRepository: Repository<DeliveryConfig>,
    private readonly lecturasEnvio: LecturasEnvioERP,
  ) {}

  async create(dto: CreateDeliveryConfigDto): Promise<DeliveryConfig> {
    await this.validarItem(dto.item);
    const config = this.deliveryConfigRepository.create(
      this.toEntityValues(dto),
    );

    return this.deliveryConfigRepository.save(config);
  }

  async findAll(): Promise<DeliveryConfig[]> {
    return this.deliveryConfigRepository.find({
      relations: ['departamentos'],
      order: { id: 'ASC' },
    });
  }

  async findOne(id: number): Promise<DeliveryConfig> {
    const config = await this.deliveryConfigRepository.findOne({
      where: { id },
      relations: ['departamentos'],
    });

    if (!config) {
      throw new NotFoundException(
        `Configuracion de delivery ${id} no encontrada`,
      );
    }

    return config;
  }

  async update(
    id: number,
    dto: UpdateDeliveryConfigDto,
  ): Promise<DeliveryConfig> {
    const config = await this.findOne(id);
    await this.validarItem(dto.item);
    Object.assign(config, this.toEntityValues(dto));

    return this.deliveryConfigRepository.save(config);
  }

  async remove(id: number): Promise<void> {
    const config = await this.findOne(id);
    await this.deliveryConfigRepository.remove(config);
  }

  async cotizarEnvio(
    distancia: number,
    provincia?: string,
    departamento?: string,
  ): Promise<DeliveryQuote> {
    this.validarDistancia(distancia);

    const itemEnv = await this.buscarItemEnvAplicable(distancia);
    if (itemEnv) {
      return this.crearCotizacion(itemEnv, 'env', null);
    }

    const config = await this.buscarConfigAplicable(
      distancia,
      provincia,
      departamento,
    );

    if (!config?.item) {
      throw new NotFoundException(
        'No hay un delivery disponible para la distancia y ubicacion indicadas',
      );
    }

    const item = await this.buscarItemConPrecio(config.item);
    if (!item) {
      throw new InternalServerErrorException(
        `La configuracion de delivery ${config.id} referencia un item inexistente o sin precio MINORISTA`,
      );
    }

    return this.crearCotizacion(item, 'delivery_config', config.id);
  }

  private async buscarItemEnvAplicable(
    distancia: number,
  ): Promise<ItemEnvioERP | null> {
    const items = await this.lecturasEnvio.listarItemsPorDistancia();

    return (
      items
        .map((item) => ({
          item,
          kms: this.extraerKmsItemEnv(item.id),
        }))
        .filter(
          ({ item, kms }) =>
            kms !== null &&
            kms >= distancia &&
            this.obtenerPrecioMinorista(item) !== null,
        )
        .sort(
          (a, b) =>
            (a.kms ?? 0) - (b.kms ?? 0) || a.item.id.localeCompare(b.item.id),
        )[0]?.item ?? null
    );
  }

  private async buscarConfigAplicable(
    distancia: number,
    provincia?: string,
    departamento?: string,
  ): Promise<DeliveryConfig | null> {
    const configs = await this.deliveryConfigRepository.find({
      where: {
        activo: true,
        item: Not(IsNull()),
      },
      relations: ['departamentos'],
    });
    const provinciaNormalizada = this.normalizarUbicacion(provincia);
    const departamentoNormalizado = this.normalizarUbicacion(departamento);

    return (
      configs
        .map((config): DeliveryConfigMatch | null => {
          if (config.kms !== null && Number(config.kms) < distancia) {
            return null;
          }

          const specificity = this.obtenerEspecificidad(
            config,
            provinciaNormalizada,
            departamentoNormalizado,
          );
          return specificity === null ? null : { config, specificity };
        })
        .filter((match): match is DeliveryConfigMatch => match !== null)
        .sort((a, b) => {
          const kmsA =
            a.config.kms === null
              ? Number.POSITIVE_INFINITY
              : Number(a.config.kms);
          const kmsB =
            b.config.kms === null
              ? Number.POSITIVE_INFINITY
              : Number(b.config.kms);

          return (
            b.specificity - a.specificity ||
            kmsA - kmsB ||
            a.config.id - b.config.id
          );
        })[0]?.config ?? null
    );
  }

  private obtenerEspecificidad(
    config: DeliveryConfig,
    provincia: string,
    departamento: string,
  ): number | null {
    const configProvincia = this.normalizarUbicacion(config.provincia);
    const tieneDepartamentos = config.departamentos?.length > 0;
    const coincideDepartamento = config.departamentos?.some(
      ({ departamento: value }) =>
        this.normalizarUbicacion(value) === departamento,
    );

    if (configProvincia && tieneDepartamentos) {
      return configProvincia === provincia && coincideDepartamento ? 4 : null;
    }
    if (tieneDepartamentos) {
      return coincideDepartamento ? 3 : null;
    }
    if (configProvincia) {
      return configProvincia === provincia ? 2 : null;
    }
    return 1;
  }

  private async validarItem(itemId?: string | null): Promise<void> {
    if (itemId === undefined || itemId === null) return;

    const normalizedItemId = itemId.trim();
    if (!normalizedItemId.startsWith('ENV')) {
      throw new BadRequestException(
        'item debe ser un producto virtual de envio con prefijo ENV',
      );
    }

    const item = await this.buscarItemConPrecio(normalizedItemId);
    if (!item) {
      throw new BadRequestException(
        `El item ${normalizedItemId} no existe o no tiene precio MINORISTA`,
      );
    }
  }

  private async buscarItemConPrecio(
    itemId: string,
  ): Promise<ItemEnvioERP | null> {
    const item = await this.lecturasEnvio.leerItemEnvio(itemId);
    return item && this.obtenerPrecioMinorista(item) !== null ? item : null;
  }

  private crearCotizacion(
    item: ItemEnvioERP,
    origen: DeliveryQuote['origen'],
    deliveryConfigId: number | null,
  ): DeliveryQuote {
    const precio = this.obtenerPrecioMinorista(item);
    if (!precio) {
      throw new InternalServerErrorException(
        `Precio MINORISTA no disponible para ${item.id}`,
      );
    }
    const precioVta = Number(precio.precioVta);
    const cotizacion =
      precio.moneda?.id === 'DOL' ? Number(precio.moneda.cotizacion || 1) : 1;
    const costoTotalExacto = this.multiplicarImportesExactos(
      String(precio.precioVta),
      precio.moneda?.id === 'DOL' ? String(precio.moneda.cotizacion) : '1',
    );

    return {
      itemId: item.id,
      descripcion: item.descripcion,
      lista: 'MINORISTA',
      moneda: precio.moneda?.id ?? null,
      precioVta,
      costoTotal: Number((precioVta * cotizacion).toFixed(2)),
      costoTotalExacto,
      origen,
      deliveryConfigId,
    };
  }

  private multiplicarImportesExactos(precio: string, factor: string): string {
    const units = (value: string): bigint => {
      const match = /^(0|[1-9]\d*)(?:\.(\d{1,4}))?$/.exec(value);
      if (!match)
        throw new InternalServerErrorException(
          'Tarifa de envio no verificable',
        );
      return (
        BigInt(match[1]) * 10000n + BigInt((match[2] ?? '').padEnd(4, '0'))
      );
    };
    const cents = (units(precio) * units(factor) + 500000n) / 1000000n;
    return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
  }

  private obtenerPrecioMinorista(item: ItemEnvioERP) {
    const precio = item.precios?.find(
      (candidate) => candidate.lista === 'MINORISTA',
    );
    if (
      !precio ||
      precio.precioVta === null ||
      precio.precioVta === '' ||
      !Number.isFinite(Number(precio.precioVta)) ||
      Number(precio.precioVta) < 0
    ) {
      return null;
    }

    if (
      precio.moneda?.id === 'DOL' &&
      (!Number.isFinite(Number(precio.moneda.cotizacion)) ||
        Number(precio.moneda.cotizacion) <= 0)
    ) {
      return null;
    }
    return precio;
  }

  private extraerKmsItemEnv(itemId: string): number | null {
    const match = itemId.match(ENV_ITEM_PATTERN);
    return match ? Number(match[1]) : null;
  }

  private normalizarUbicacion(value?: string | null): string {
    return (value ?? '')
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('es-AR');
  }

  private validarDistancia(distancia: number): void {
    if (!Number.isFinite(distancia) || distancia < 0) {
      throw new BadRequestException(
        'distancia debe ser un numero mayor o igual a cero',
      );
    }
  }

  private toEntityValues(
    dto: CreateDeliveryConfigDto | UpdateDeliveryConfigDto,
  ): Partial<DeliveryConfig> {
    const values: Partial<DeliveryConfig> = {};

    if (dto.telefono !== undefined) {
      values.telefono = dto.telefono?.trim() || null;
    }
    if (dto.api_key !== undefined) {
      values.api_key = dto.api_key?.trim() || null;
    }
    if (dto.telegram_chat_id !== undefined) {
      values.telegram_chat_id = dto.telegram_chat_id?.trim() || null;
    }
    if (dto.descripcion !== undefined) {
      values.descripcion = dto.descripcion?.trim() || null;
    }
    if (dto.item !== undefined) values.item = dto.item?.trim() || null;
    if (dto.provincia !== undefined) {
      values.provincia = dto.provincia?.trim() || null;
    }
    if (dto.departamentos !== undefined || dto.departamento !== undefined) {
      const departamentos =
        dto.departamentos !== undefined
          ? (dto.departamentos ?? [])
          : dto.departamento
            ? [dto.departamento]
            : [];
      values.departamentos = this.normalizarDepartamentos(departamentos);
    }
    if (dto.kms !== undefined) values.kms = dto.kms;
    if (dto.activo !== undefined) values.activo = dto.activo;

    return values;
  }

  private normalizarDepartamentos(
    departamentos: string[],
  ): DeliveryConfigDepartamento[] {
    const unicos = new Map<string, string>();
    for (const departamento of departamentos) {
      const value = departamento.trim();
      if (value) unicos.set(this.normalizarUbicacion(value), value);
    }
    return [...unicos.values()].map(
      (departamento) => ({ departamento }) as DeliveryConfigDepartamento,
    );
  }
}
