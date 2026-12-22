import { ReservaWgHttp } from './reserva-wg-http.adapter';
import { WgApiError } from '../wg/wg-api-error';
import type { AltaPedidoWg } from '../wg/wg-contracts';

const alta = (letra = 'a'): AltaPedidoWg => ({
  origen: 'tienda',
  externalId: 'test-' + letra.repeat(32),
  fecha: '2026-12-18 12:00:00',
  factura: 'X',
  cliente: { dni: '30111222' },
  items: [{ item: 'SKU-FICTICIO', cantidad: 1, precio: '100.01', ajuste: 0 }],
  descuento: { porcentaje: 0, cupon: null },
  envio: { modo: 'retira', direccion: '', transporte: null, costo: '0.00' },
  pago: { medio: 'TRANSFERENCIA', estado: 'pendiente', importe: '100.01' },
  reservar: true,
  notas: '',
  vendedor: 'WEB',
});
const cliente = () => ({
  identidad: jest.fn().mockResolvedValue({
    nombre: 'tienda-prueba-2',
    origen: 'tienda',
    empresa: 'principal',
    permisos: ['catalogo', 'pedidos'],
  }),
  consultarPedido: jest
    .fn()
    .mockRejectedValue(new WgApiError('definitivo', 'no existe', 404, {})),
  crearPedido: jest.fn().mockResolvedValue({ estado: 'reservado' }),
});

describe('adaptador de reserva reutilizable, sin trafico real', () => {
  it('deshabilitado por defecto no envia credenciales ni pedidos', async () => {
    const c = cliente();
    await expect(new ReservaWgHttp(c).reservar(alta())).rejects.toMatchObject({
      status: 403,
    });
    expect(c.identidad).not.toHaveBeenCalled();
    expect(c.crearPedido).not.toHaveBeenCalled();
  });
  it('permite diferentes reservas y conserva externalId e importes', async () => {
    const c = cliente(),
      adapter = new ReservaWgHttp(c, true);
    await adapter.reservar(alta('a'));
    await adapter.reservar(alta('b'));
    expect(c.crearPedido.mock.calls).toEqual([[alta('a')], [alta('b')]]);
  });
  it.each([
    { nombre: 'tienda', origen: 'tienda', permisos: ['pedidos'] },
    // Identidad anterior: ya no autorizada aunque tenga todo lo demas.
    {
      nombre: 'tienda-prueba',
      origen: 'tienda',
      empresa: 'principal',
      permisos: ['catalogo', 'pedidos'],
    },
    {
      nombre: 'tienda-prueba-2',
      origen: 'otro',
      empresa: 'principal',
      permisos: ['catalogo', 'pedidos'],
    },
    {
      nombre: 'tienda-prueba-2',
      origen: 'tienda',
      empresa: 'otra',
      permisos: ['catalogo', 'pedidos'],
    },
    {
      nombre: 'tienda-prueba-2',
      origen: 'tienda',
      permisos: ['catalogo', 'pedidos'],
    },
    {
      nombre: 'tienda-prueba-2',
      origen: 'tienda',
      empresa: 'principal',
      permisos: ['pedidos'],
    },
    {
      nombre: 'tienda-prueba-2',
      origen: 'tienda',
      empresa: 'principal',
      permisos: ['catalogo', 'pedidos', 'admin'],
    },
    {
      nombre: 'tienda-prueba-2',
      origen: 'tienda',
      empresa: 'principal',
      permisos: ['pedidos', 'pedidos'],
    },
    null,
  ])('bloquea identidad o permisos no autorizados: %j', async (yo) => {
    const c = cliente();
    c.identidad.mockResolvedValue(yo);
    await expect(
      new ReservaWgHttp(c, true).reservar(alta()),
    ).rejects.toMatchObject({ status: 403 });
    expect(c.crearPedido).not.toHaveBeenCalled();
  });
  it.each([undefined, 401, 403, 423, 503])(
    'preconsulta incierta/error %s nunca habilita ALTA',
    async (status) => {
      const c = cliente();
      c.consultarPedido.mockRejectedValue(
        new WgApiError('ambiguo', 'ficticio', status, {}),
      );
      await new ReservaWgHttp(c, true).reservar(alta());
      expect(c.crearPedido).not.toHaveBeenCalled();
    },
  );
  it.each([
    { caminoViejo: true },
    { pagoGuardado: true },
    { pagadoSinStock: true },
  ])('404 con evidencia %j no crea otro pedido', async (detalle) => {
    const c = cliente();
    c.consultarPedido.mockRejectedValue(
      new WgApiError('definitivo', 'ficticio', 404, { detalle }),
    );
    await new ReservaWgHttp(c, true).reservar(alta());
    expect(c.crearPedido).not.toHaveBeenCalled();
  });
  it('timeout de ALTA se devuelve ambiguo y una consulta no escribe', async () => {
    const c = cliente(),
      adapter = new ReservaWgHttp(c, true);
    c.crearPedido.mockRejectedValue(Error('timeout'));
    expect(await adapter.reservar(alta())).toEqual({});
    await adapter.consultar(alta().externalId);
    expect(c.crearPedido).toHaveBeenCalledTimes(1);
  });
});
