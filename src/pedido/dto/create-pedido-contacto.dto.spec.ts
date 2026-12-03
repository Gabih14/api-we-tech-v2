import { ValidationPipe } from '@nestjs/common';
import { CreatePedidoDto } from './create-pedido.dto';

describe('Contacto opcional al crear un pedido', () => {
  const pipe = new ValidationPipe({ transform: true });
  const validar = (cambios: Record<string, unknown>) =>
    pipe.transform(
      {
        cliente_nombre: 'Cliente',
        cliente_cuit: '20432802281',
        cliente_mail: 'cliente@example.com',
        email: 'cliente@example.com',
        telefono: '2615551234',
        mobile: '2615551234',
        calle: 'Calle',
        ciudad: 'Ciudad',
        region: 'Mendoza',
        pais: 'AR',
        codigo_postal: '5500',
        productos: [{ nombre: 'ITEM', cantidad: 1 }],
        billing_address: {
          street: 'Calle',
          number: '123',
          city: 'Ciudad',
          region: 'Mendoza',
          country: 'AR',
          postal_code: '5500',
        },
        tipo_envio: 'pickup',
        costo_envio: 0,
        observaciones: '',
        ...cambios,
      },
      { type: 'body', metatype: CreatePedidoDto },
    );

  it('mantiene el payload anterior', async () => {
    await expect(validar({})).resolves.toBeInstanceOf(CreatePedidoDto);
  });

  it('permite omitir los campos duplicados al enviar decisiones por campo', async () => {
    await expect(
      validar({
        email: undefined,
        cliente_mail: undefined,
        telefono: undefined,
        mobile: undefined,
        contacto: {
          email: { usarExistente: true },
          telefono: { usarExistente: false, valor: '2615551234' },
        },
      }),
    ).resolves.toBeInstanceOf(CreatePedidoDto);
  });

  it.each([
    null,
    [],
    'contacto',
    { email: null },
    { telefono: [] },
    { email: { usarExistente: 'true' } },
    { telefono: { valor: '2615551234' } },
  ])('rechaza estructuras de contacto invalidas: %p', async (contacto) => {
    await expect(validar({ contacto })).rejects.toThrow();
  });
});
