import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { isEmail, validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VtaCliente } from './entities/vta_cliente.entity';
import { CreateVtaClienteDto } from './dto/create-vta_cliente.dto';
import { UpdateVtaClienteDto } from './dto/update-vta_cliente.dto';
import { CreateClienteDireccionLinkDto } from './dto/create-cliente-direccion-link.dto';
import { ClienteDireccionLink } from './entities/cliente-direccion-link.entity';
import type { DireccionSeparada } from '../maps/maps.service';
import { ContactoCheckoutDto } from './dto/contacto-checkout.dto';

@Injectable()
export class VtaClienteService {
  private readonly logger = new Logger(VtaClienteService.name);

  constructor(
    @InjectRepository(VtaCliente)
    private readonly repo: Repository<VtaCliente>,
    @InjectRepository(ClienteDireccionLink, 'back')
    private readonly direccionLinkRepo: Repository<ClienteDireccionLink>,
  ) {}

  /**
   * Busca un cliente por CUIT (id). Si no existe, lo crea.
   * Si existe y cambió algún dato, lo actualiza.
   */
  /* findOrCreateOrUpdate */
  async findOrCreateOrUpdate(
    dto: CreateVtaClienteDto,
    options: {
      preservarDatosFiscalesExistentes?: boolean;
      preservarNombresExistentes?: boolean;
    } = {},
  ): Promise<VtaCliente> {
    const clienteDto = this.normalizarClienteDto(dto);

    if (!clienteDto.id) {
      throw new Error('El cliente debe tener un CUIT válido como ID.');
    }

    const existing = await this.repo.findOne({ where: { id: clienteDto.id } });

    if (existing) {
      const updateDto = this.omitirValoresVacios(clienteDto);

      // Los datos elegidos para emitir un comprobante corresponden a esa
      // operacion y no deben reclasificar fiscalmente a un cliente del ERP.
      if (options.preservarDatosFiscalesExistentes) {
        delete updateDto.condicionIva;
        delete updateDto.tipoDocumento;
      }

      if (options.preservarNombresExistentes) {
        delete updateDto.razonSocial;
        delete updateDto.nombreComercial;
      }

      // Chequea si hay diferencias
      const hasChanges = Object.entries(updateDto).some(
        ([key, value]) => value !== (existing as any)[key],
      );

      if (hasChanges) {
        await this.repo.update(clienteDto.id, updateDto);
      }

      // ✅ Asegurar que retornamos el cliente actualizado
      const updated = await this.repo.findOne({ where: { id: clienteDto.id } });
      if (!updated) {
        throw new Error('Error al recuperar el cliente actualizado');
      }
      return updated;
    }

    const nuevoCliente = this.repo.create({
      ...clienteDto,
      id: clienteDto.id,
      razonSocial: clienteDto.razonSocial || 'Cliente sin nombre', // ✅ Quitar dto.name
      nombreComercial: clienteDto.nombreComercial || null,          // ✅ Quitar dto.name
      tipoDocumento: clienteDto.tipoDocumento || 'CUIL',
      numeroDocumento: clienteDto.numeroDocumento || clienteDto.id,
      email: clienteDto.email || null,
      telefono: clienteDto.telefono || null,
      condicionIva: clienteDto.condicionIva || 'CF',
      visible: clienteDto.visible ?? true,
      contacto: clienteDto.contacto || null,
    });

    return this.repo.save(nuevoCliente);
  }

  async create(dto: CreateVtaClienteDto) {
    const cliente = this.repo.create(this.normalizarClienteDto(dto));
    return this.repo.save(cliente);
  }

  private omitirValoresVacios<T extends Record<string, any>>(dto: T): Partial<T> {
    return Object.fromEntries(
      Object.entries(dto).filter(([, value]) => {
        if (value === undefined || value === null) return false;
        if (typeof value === 'string' && value.trim() === '') return false;
        return true;
      }),
    ) as Partial<T>;
  }

  /**
   * 🚩 Detecta direcciones que entraron sin parsear (formatted_address crudo de
   * Google, o con el CP pegado en el medio del string). No bloquea el guardado
   * para no cortar un pedido en curso: deja el caso logueado para revisión.
   */
  private direccionSospechosa(direccion?: string): boolean {
    if (!direccion) return false;
    // Termina en ", Argentina" -> es un formatted_address crudo
    if (/,\s*Argentina\s*$/i.test(direccion)) return true;
    // Tiene un código postal pegado en el medio del string
    if (/,\s*[A-Z]?\d{4}[A-Z]{0,3}\s+\S/.test(direccion)) return true;
    return false;
  }

  private normalizarClienteDto(
    dto: Partial<CreateVtaClienteDto>,
  ): Partial<CreateVtaClienteDto> {
    const telefono = this.formatearTelefono(dto.telefono);

    if (this.direccionSospechosa(dto.direccion)) {
      this.logger.warn(
        `Cliente ${dto.id ?? 's/id'}: dirección sin parsear, revisar a mano -> "${dto.direccion}"`,
      );
    }

    return {
      ...dto,
      razonSocial: this.capitalizarPalabras(dto.razonSocial),
      numeroDocumento: this.formatearNumeroDocumento(
        dto.numeroDocumento || dto.id,
      ),
      telefono,
      contacto: telefono,
      cpa: this.normalizarCpa(dto.cpa),
      condicionIva: dto.condicionIva || 'CF',
    };
  }

  /**
   * 📮 El ERP guarda el CP corto de 4 dígitos (2.645 de 2.653 registros), no el
   * CPA extendido de Google. De "M5502HAN" o "M5539 Las Heras" saca "5502"/"5539".
   */
  private normalizarCpa(value?: string): string | undefined {
    if (!value) return undefined;

    const corto = value.match(/\d{4}/);
    return corto ? corto[0] : value;
  }

  private capitalizarPalabras(value?: string): string | undefined {
    if (!value) return undefined;

    return value
      .trim()
      .split(/(\s+)/)
      .map((parte) => {
        if (parte.trim() === '') return parte;
        return (
          parte.charAt(0).toLocaleUpperCase('es-AR') +
          parte.slice(1).toLocaleLowerCase('es-AR')
        );
      })
      .join('');
  }

  private formatearNumeroDocumento(value?: string): string | undefined {
    if (!value) return undefined;

    const digitos = value.replace(/\D/g, '');
    if (digitos.length !== 11) {
      return value;
    }

    return `${digitos.slice(0, 2)}-${digitos.slice(2, 10)}-${digitos.slice(10)}`;
  }

  private formatearTelefono(value?: string): string | undefined {
    if (!value) return undefined;

    const digitos = value.replace(/\D/g, '');
    if (!digitos) {
      return value;
    }

    // 📞 Se guarda siempre como "549" + número nacional, sin el "+".
    // El código de país puede venir repetido ("54954...", "5454...") cuando el
    // cliente lo tipea a mano en un campo que ya tiene el +54 9 fijo al lado:
    // se saca tantas veces como aparezca.
    let nacional = digitos;
    while (/^54/.test(nacional)) {
      const resto = nacional.replace(/^549?/, '');
      if (!resto) break;
      nacional = resto;
    }

    // Saca el 0 de larga distancia (0261... -> 261...)
    nacional = nacional.replace(/^0+/, '');

    // Saca el 15 de los celulares viejos (0261 15 2533669): con el 549 adelante
    // el 15 no va. Solo si al sacarlo quedan los 10 dígitos de un número real.
    if (nacional.length === 12) {
      const sinQuince = nacional.replace(/^(\d{2,4})15(?=\d)/, '$1');
      if (sinQuince.length === 10) {
        nacional = sinQuince;
      }
    }

    // Si quedó algo que no puede ser un número argentino, se deja el valor
    // original para que alguien lo revise en vez de guardar un dato inventado.
    if (nacional.length < 8) {
      return value;
    }

    return `549${nacional}`;
  }

  async findAll() {
    const clientes = await this.repo.find();
    return clientes.map(cliente => ({
      ...cliente,
      id: cliente.id.replace(/-/g, '')
    }));
  }

  async findOne(id: string) {
    const cliente = await this.repo.findOne({ where: { id } });
    if (!cliente) return null;
    const direccionLink = await this.findDireccionLink(id);

    return {
      ...cliente,
      id: cliente.id.replace(/-/g, ''),
      // 🏠 Misma forma que devuelve /maps/distance, para que el checkout use un
      // solo mapeo al autocompletar (cliente que vuelve vs. dirección nueva).
      direccionSeparada: this.separarDireccionCliente(cliente),
      direccionLink,
    };
  }

  async resolverContactoCheckout(
    cuit: string,
    contacto: ContactoCheckoutDto,
    datos: { email: string; telefono: string },
  ) {
    if (
      !contacto ||
      typeof contacto !== 'object' ||
      Array.isArray(contacto) ||
      validateSync(plainToInstance(ContactoCheckoutDto, contacto)).length
    ) {
      throw new BadRequestException('El contacto de checkout no es válido.');
    }
    if (
      typeof cuit !== 'string' ||
      !/^(?:\d{11}|\d{2}-\d{8}-\d)$/.test(cuit)
    ) {
      throw new BadRequestException('Ingresá un CUIT de 11 dígitos.');
    }
    const id = cuit.replaceAll('-', '');
    const select = { id: true, email: true, telefono: true } as const;
    const cliente =
      (await this.repo.findOne({ select, where: { id } })) ??
      (await this.repo.findOne({
        select,
        where: { id: this.formatearNumeroDocumento(id) },
      }));
    const cambios: Partial<Pick<VtaCliente, 'email' | 'telefono' | 'contacto'>> = {};
    const resuelto = { ...datos };
    for (const campo of ['email', 'telefono'] as const) {
      const opcion = contacto[campo];
      if (opcion === undefined) continue;
      if (opcion.usarExistente && opcion.valor !== undefined) {
        throw new BadRequestException(
          `Indicá si querés conservar o modificar ${campo}.`,
        );
      }
      const valor = opcion.usarExistente ? cliente?.[campo] : opcion.valor;
      const limpio = typeof valor === 'string' ? valor.trim() : '';
      const valido =
        campo === 'email'
          ? isEmail(limpio) && limpio.length <= 256
          : /^[+\d\s().-]+$/.test(limpio) &&
            /^\d{8,15}$/.test(limpio.replace(/\D/g, ''));
      if (!valido || limpio.includes('*')) {
        throw new BadRequestException(
          `Completá ${campo} con un dato válido; no se puede usar el dato guardado o está incompleto.`,
        );
      }
      resuelto[campo] =
        opcion.usarExistente || campo === 'email'
          ? limpio
          : this.formatearTelefono(limpio)!;
      if (!opcion.usarExistente) {
        cambios[campo] = resuelto[campo];
        if (campo === 'telefono') cambios.contacto = resuelto.telefono;
      }
    }
    if (
      !isEmail(resuelto.email ?? '') ||
      !/^[+\d\s().-]+$/.test(resuelto.telefono ?? '') ||
      !/^\d{8,15}$/.test((resuelto.telefono ?? '').replace(/\D/g, ''))
    ) {
      throw new BadRequestException('Completá email y teléfono con datos válidos.');
    }
    return {
      ...resuelto,
      clienteId: cliente?.id ?? id,
      actualizacion:
        cliente && Object.keys(cambios).length
          ? { id: cliente.id, cambios }
          : null,
    };
  }

  async actualizarContactoCheckout(
    actualizacion: {
      id: string;
      cambios: Partial<Pick<VtaCliente, 'email' | 'telefono' | 'contacto'>>;
    },
  ) {
    await this.repo.update(actualizacion.id, actualizacion.cambios);
  }

  async findCheckoutSummary(cuit: string) {
    const formateado = this.formatearNumeroDocumento(cuit) ?? cuit;
    const select = {
      id: true,
      razonSocial: true,
      email: true,
      telefono: true,
      direccion: true,
      localidad: true,
      cpa: true,
      observaciones: true,
    } as const;
    const cliente = (await this.repo.findOne({ select, where: { id: cuit } })) ??
      (await this.repo.findOne({ select, where: { id: formateado } }));
    if (!cliente) return null;
    const direccionLink =
      (await this.findDireccionLink(cuit)) ??
      (formateado !== cuit ? await this.findDireccionLink(formateado) : null);
    const { calle, numero, ciudad, codigoPostal } =
      this.separarDireccionCliente(cliente);
    const hints = this.ocultarContactoCheckout(cliente.email, cliente.telefono);
    return {
      razonSocial: cliente.razonSocial,
      emailHint: hints.email,
      telefonoHint: hints.telefono,
      observaciones: cliente.observaciones ?? null,
      direccionSeparada: { calle, numero, ciudad, codigoPostal },
      direccionLink: direccionLink
        ? {
            link: direccionLink.link,
            ...(direccionLink.latitud != null && direccionLink.longitud != null
              ? { pin: { latitud: direccionLink.latitud, longitud: direccionLink.longitud } }
              : {}),
          }
        : null,
    };
  }

  ocultarContactoCheckout(email: string | null, telefono: string | null) {
    return { email: this.maskEmail(email), telefono: this.maskPhone(telefono) };
  }

  private maskEmail(email: string | null): string | null {
    const value = email?.trim();
    if (!value) return null;

    const match = /^([a-z0-9])[^@\s]*@([a-z0-9])[^@\s]*\.[a-z]{2,}$/i.exec(
      value,
    );
    return match ? `${match[1]}***@${match[2]}***.***` : '***';
  }

  private maskPhone(phone: string | null): string | null {
    const value = phone?.trim();
    if (!value) return null;

    const digits = value.replace(/\D/g, '');
    return digits.length >= 8 ? `****${digits.slice(-4)}` : '****';
  }

  async findDireccionLink(
    clienteId: string,
  ): Promise<ClienteDireccionLink | null> {
    return this.direccionLinkRepo.findOne({ where: { clienteId } });
  }

  async saveDireccionLink(
    clienteId: string,
    dto: CreateClienteDireccionLinkDto,
  ): Promise<ClienteDireccionLink> {
    const link = dto.link.trim();
    const existente = dto.pin === undefined
      ? await this.findDireccionLink(clienteId)
      : null;
    const actualizarPin = dto.pin !== undefined || existente?.link !== link;
    const direccionLink = this.direccionLinkRepo.create({
      clienteId,
      link,
      direccionTexto: this.nullIfBlank(dto.direccionTexto),
      etiqueta: this.nullIfBlank(dto.etiqueta),
      ...(actualizarPin && {
        latitud: dto.pin?.latitud ?? null,
        longitud: dto.pin?.longitud ?? null,
      }),
    });

    return this.direccionLinkRepo.save(direccionLink);
  }

  async removeDireccionLink(clienteId: string) {
    const result = await this.direccionLinkRepo.delete(clienteId);
    return typeof result.affected === 'number' && result.affected > 0
      ? { message: `Link de direccion del cliente ${clienteId} eliminado.` }
      : { message: `Link de direccion del cliente ${clienteId} no encontrado.` };
  }

  private nullIfBlank(value?: string): string | null {
    if (value === undefined || value === null) return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }

  /**
   * 🏠 Arma el objeto direccionSeparada desde las columnas del ERP. El ERP guarda
   * calle+número juntos en `direccion` (varchar único, esquema compartido con
   * Nacional Gestión), así que `numero` va vacío y todo queda en `calle`: al
   * enviar el pedido el front recombina en `calle` igual, sin perder nada.
   */
  private separarDireccionCliente(cliente: VtaCliente): DireccionSeparada {
    const { calle, numero } = this.separarCalleNumero(cliente.direccion ?? '');
    return {
      calle,
      numero,
      ciudad: cliente.localidad ?? '',
      provincia: cliente.provincia ?? '',
      codigoPostal: this.normalizarCpa(cliente.cpa ?? undefined) ?? '',
      pais: cliente.pais ?? 'Argentina',
    };
  }

  /**
   * 🔢 Separa "calle número" (como lo guarda el ERP en una sola columna) en dos
   * campos para prellenar el checkout. Corta en el primer número que aparece
   * DESPUÉS de una letra, así "9 de Julio 1779" no confunde el 9 del nombre con
   * la altura. Es una división best-effort solo para prellenar: es lossless
   * porque el front vuelve a concatenar calle+número al enviar el pedido, así
   * que un corte imperfecto ("984 4") no corrompe el dato guardado.
   */
  private separarCalleNumero(direccion: string): {
    calle: string;
    numero: string;
  } {
    const match = direccion.match(/^(.*?\p{L}.*?)\s+(\d.*)$/u);
    if (!match) return { calle: direccion.trim(), numero: '' };
    return { calle: match[1].trim(), numero: match[2].trim() };
  }

  async update(id: string, dto: UpdateVtaClienteDto) {
    const updateDto = this.omitirValoresVacios(dto);
    if (Object.keys(updateDto).length > 0) {
      await this.repo.update(id, updateDto);
    }
    return this.findOne(id);
  }

  async remove(id: string) {
    const result = await this.repo.delete(id);
    return typeof result.affected === 'number' && result.affected > 0
      ? { message: `Cliente ${id} eliminado.` }
      : { message: `Cliente ${id} no encontrado.` };
  }
}
