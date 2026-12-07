import { VtaClienteService } from './vta_cliente.service';
import { CreateVtaClienteDto } from './dto/create-vta_cliente.dto';

describe('VtaClienteService', () => {
  const repo = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn((data) => data),
    save: jest.fn(async (data) => data),
    update: jest.fn(async () => undefined),
  };
  const direccionLinkRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn((data) => data),
    save: jest.fn(async (data) => data),
    update: jest.fn(async () => undefined),
    delete: jest.fn(async () => ({ affected: 1 })),
  };

  let service: VtaClienteService;

  beforeEach(() => {
    jest.clearAllMocks();
    direccionLinkRepo.find.mockResolvedValue([]);
    direccionLinkRepo.findOne.mockResolvedValue(null);
    service = new VtaClienteService(repo as any, direccionLinkRepo as any);
  });

  describe('contacto de checkout', () => {
    const datos = { email: 'nuevo@example.com', telefono: '2615551234' };
    const existente = {
      id: '20-43280228-1',
      email: 'guardado@example.com',
      telefono: '5492615559999',
    };

    beforeEach(() => {
      repo.findOne.mockImplementation(async ({ where }) =>
        where.id === existente.id ? existente : null,
      );
    });

    it('recupera ambos contactos sin actualizar la ficha y admite CUIT con guiones', async () => {
      const result = await service.resolverContactoCheckout(existente.id, {
        email: { usarExistente: true }, telefono: { usarExistente: true },
      }, datos);
      expect(result).toEqual({
        email: existente.email, telefono: existente.telefono, clienteId: existente.id, actualizacion: null,
      });
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('conserva email y actualiza solo telefono y contacto en la ficha original', async () => {
      const result = await service.resolverContactoCheckout('20432802281', {
        email: { usarExistente: true },
        telefono: { usarExistente: false, valor: '0261 15 5551234' },
      }, datos);
      expect(result.email).toBe(existente.email);
      expect(result.telefono).toBe('5492615551234');
      await service.actualizarContactoCheckout(result.actualizacion!);
      expect(repo.update).toHaveBeenCalledWith(existente.id, {
        telefono: '5492615551234', contacto: '5492615551234',
      });
    });

    it('modifica solo email y conserva telefono', async () => {
      const result = await service.resolverContactoCheckout('20432802281', {
        email: { usarExistente: false, valor: 'nuevo@example.com' },
        telefono: { usarExistente: true },
      }, datos);
      await service.actualizarContactoCheckout(result.actualizacion!);
      expect(repo.update).toHaveBeenCalledWith(existente.id, { email: datos.email });
      expect(result.telefono).toBe(existente.telefono);
    });

    it.each([
      { email: { usarExistente: true, valor: 'nuevo@example.com' } },
      { email: { usarExistente: false, valor: 'm***@g***.***' } },
      { telefono: { usarExistente: false, valor: '****1234' } },
      { email: { usarExistente: false } },
      { telefono: { usarExistente: false, valor: '123' } },
    ])('rechaza decisiones contradictorias o contactos incompletos: %p', async (contacto) => {
      await expect(service.resolverContactoCheckout('20432802281', contacto, datos))
        .rejects.toThrow();
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('rechaza conservar un contacto inexistente', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.resolverContactoCheckout('20432802281', {
        email: { usarExistente: true },
      }, datos)).rejects.toThrow();
      repo.findOne.mockResolvedValue({ ...existente, telefono: null });
      await expect(service.resolverContactoCheckout('20432802281', {
        telefono: { usarExistente: true },
      }, datos)).rejects.toThrow();
    });

    it.each([null, [], 'contacto', { email: null }, { telefono: { usarExistente: 'true' } }])(
      'valida el contacto aun sin ValidationPipe: %p', async (contacto) => {
        await expect(service.resolverContactoCheckout('20432802281', contacto as any, datos))
          .rejects.toThrow();
      },
    );
  });

  describe('findOne -> direccionSeparada', () => {
    it('mapea las columnas del ERP a la misma forma que /maps/distance', async () => {
      repo.findOne.mockResolvedValue({
        id: '20432802281',
        direccion: 'Jujuy 984 4',
        localidad: '4° Seccion - Capital',
        provincia: 'Mendoza',
        cpa: 'M5502HAN',
        pais: null,
      });

      const cliente = await service.findOne('20432802281');

      expect(cliente?.direccionSeparada).toEqual({
        calle: 'Jujuy',
        numero: '984 4',
        ciudad: '4° Seccion - Capital',
        provincia: 'Mendoza',
        codigoPostal: '5502',
        pais: 'Argentina',
      });
    });

    it('no confunde el número del nombre de la calle con la altura', async () => {
      repo.findOne.mockResolvedValue({
        id: '1',
        direccion: '9 de Julio 1779',
        localidad: 'Mendoza',
        provincia: 'Mendoza',
        cpa: '5500',
        pais: null,
      });

      const cliente = await service.findOne('1');

      expect(cliente?.direccionSeparada).toMatchObject({
        calle: '9 de Julio',
        numero: '1779',
      });
    });

    it('usa el pais guardado cuando existe y no rompe con columnas vacías', async () => {
      repo.findOne.mockResolvedValue({
        id: '20432802281',
        direccion: null,
        localidad: null,
        provincia: null,
        cpa: null,
        pais: 'Chile',
      });

      const cliente = await service.findOne('20432802281');

      expect(cliente?.direccionSeparada).toEqual({
        calle: '',
        numero: '',
        ciudad: '',
        provincia: '',
        codigoPostal: '',
        pais: 'Chile',
      });
    });

    it('devuelve null cuando el cliente no existe', async () => {
      repo.findOne.mockResolvedValue(null);
      expect(await service.findOne('999')).toBeNull();
    });
  });

  describe('normalización al crear', () => {
    const crear = async (dto: Partial<CreateVtaClienteDto>) => {
      repo.findOne.mockResolvedValue(null);
      await service.findOrCreateOrUpdate(dto as CreateVtaClienteDto);
      return repo.save.mock.calls[0][0];
    };

    it('saca el código de país duplicado del teléfono y guarda 549...', async () => {
      const saved = await crear({
        id: '20432802281',
        telefono: '+549 54 2612533669',
      });
      expect(saved.telefono).toBe('5492612533669');
      expect(saved.contacto).toBe('5492612533669');
    });

    it('acorta el CPA extendido a 4 dígitos', async () => {
      const saved = await crear({ id: '20432802281', cpa: 'M5539 Las Heras' });
      expect(saved.cpa).toBe('5539');
    });

    it('usa CUIL por defecto para consumidor final', async () => {
      const saved = await crear({ id: '20432802281' });
      expect(saved.tipoDocumento).toBe('CUIL');
    });
  });

  describe('actualizacion de clientes existentes', () => {
    it('preserva condicion de IVA y tipo de documento cuando lo pide el checkout', async () => {
      const existing = {
        id: '20432802281',
        razonSocial: 'Cliente existente',
        email: 'anterior@test.com',
        condicionIva: 'MT',
        tipoDocumento: 'CUIT',
      };
      repo.findOne.mockResolvedValue(existing);

      await service.findOrCreateOrUpdate(
        {
          id: existing.id,
          razonSocial: existing.razonSocial,
          email: 'nuevo@test.com',
          condicionIva: 'CF',
          tipoDocumento: 'CUIL',
        } as CreateVtaClienteDto,
        { preservarDatosFiscalesExistentes: true },
      );

      expect(repo.update).toHaveBeenCalledWith(
        existing.id,
        expect.objectContaining({ email: 'nuevo@test.com' }),
      );
      const update = (repo.update as jest.Mock).mock.calls[0][1];
      expect(update).not.toHaveProperty('condicionIva');
      expect(update).not.toHaveProperty('tipoDocumento');
    });

    it('preserva razon social y nombre comercial cuando lo pide el checkout', async () => {
      const existing = {
        id: '30999999995',
        razonSocial: 'Empresa SA',
        nombreComercial: 'WE TECH',
        email: 'anterior@empresa.com',
      };
      repo.findOne.mockResolvedValue(existing);

      await service.findOrCreateOrUpdate(
        {
          id: existing.id,
          razonSocial: 'Empresa Sa',
          nombreComercial: 'We Tech',
          email: 'nuevo@empresa.com',
        } as CreateVtaClienteDto,
        { preservarNombresExistentes: true },
      );

      expect(repo.update).toHaveBeenCalledWith(
        existing.id,
        expect.objectContaining({ email: 'nuevo@empresa.com' }),
      );
      const update = (repo.update as jest.Mock).mock.calls[0][1];
      expect(update).not.toHaveProperty('razonSocial');
      expect(update).not.toHaveProperty('nombreComercial');
    });

    it('aplica los datos fiscales al crear un cliente desde el checkout', async () => {
      repo.findOne.mockResolvedValue(null);

      await service.findOrCreateOrUpdate(
        {
          id: '20999999991',
          condicionIva: 'RI',
          tipoDocumento: 'CUIT',
        } as CreateVtaClienteDto,
        { preservarDatosFiscalesExistentes: true },
      );

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ condicionIva: 'RI', tipoDocumento: 'CUIT' }),
      );
    });

    it('guarda la razon social al crear un cliente desde el checkout', async () => {
      repo.findOne.mockResolvedValue(null);

      await service.findOrCreateOrUpdate(
        {
          id: '30999999995',
          razonSocial: 'Empresa SA',
        } as CreateVtaClienteDto,
        { preservarNombresExistentes: true },
      );

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ razonSocial: 'Empresa Sa' }),
      );
    });

    it('permite actualizar datos fiscales fuera del flujo protegido', async () => {
      const existing = {
        id: '20432802281',
        condicionIva: 'MT',
        tipoDocumento: 'CUIT',
      };
      repo.findOne.mockResolvedValue(existing);

      await service.findOrCreateOrUpdate({
        id: existing.id,
        condicionIva: 'RI',
        tipoDocumento: 'CUIT',
      } as CreateVtaClienteDto);

      expect(repo.update).toHaveBeenCalledWith(
        existing.id,
        expect.objectContaining({ condicionIva: 'RI' }),
      );
    });
  });

  describe('link de direccion', () => {
    it('guarda un unico link por cliente y sobreescribe por clienteId', async () => {
      const saved = await service.saveDireccionLink('20432802281', {
        link: 'https://maps.app.goo.gl/test',
        direccionTexto: ' Jujuy 984 ',
        etiqueta: ' Casa ',
      });

      expect(direccionLinkRepo.update).not.toHaveBeenCalled();
      expect(saved).toMatchObject({
        clienteId: '20432802281',
        link: 'https://maps.app.goo.gl/test',
        direccionTexto: 'Jujuy 984',
        etiqueta: 'Casa',
      });
    });

    it('guarda ambos componentes del pin, incluyendo cero', async () => {
      const saved = await service.saveDireccionLink('20432802281', {
        link: 'https://maps.app.goo.gl/test',
        pin: { latitud: 0, longitud: -68.79 },
      });

      expect(saved).toMatchObject({ latitud: 0, longitud: -68.79 });
    });

    it('conserva las coordenadas al guardar de nuevo el mismo link desde checkout', async () => {
      const link = 'https://maps.app.goo.gl/test';
      direccionLinkRepo.findOne.mockResolvedValueOnce({ link });

      await service.saveDireccionLink('20432802281', { link, etiqueta: 'checkout' });

      expect(direccionLinkRepo.save.mock.calls[0][0]).not.toHaveProperty('latitud');
      expect(direccionLinkRepo.save.mock.calls[0][0]).not.toHaveProperty('longitud');
    });
  });
});
