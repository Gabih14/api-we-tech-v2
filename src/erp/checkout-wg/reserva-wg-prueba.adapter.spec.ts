import { WgApiError } from '../wg/wg-api-error';
import type { AltaPedidoWg } from '../wg/wg-contracts';
import { huellaComercialAltaWg } from './checkout-wg.presupuesto';
import { reservado } from './ensayo/reserva-wg-simulada';
import { ReservaWgPruebaHttp } from './reserva-wg-prueba.adapter';

const EXTERNAL = 'test-' + 'a'.repeat(32);
const alta = (cantidad = 1): AltaPedidoWg => ({
  origen: 'tienda',
  externalId: EXTERNAL,
  fecha: '2026-12-15 10:00:00',
  factura: 'X',
  cliente: { dni: '30111222', razonSocial: 'Cliente ficticio' },
  items: [{ item: 'SKU-1', cantidad, precio: '100.00', ajuste: 0 }],
  descuento: { porcentaje: 0, cupon: null },
  envio: { modo: 'retira', direccion: '', transporte: null, costo: '0.00' },
  pago: { medio: 'TRANSFERENCIA', estado: 'pendiente', importe: '100.00' },
  reservar: true,
  notas: '',
  vendedor: 'WEB',
});
const noExiste = () =>
  new WgApiError('definitivo', 'recurso inexistente', 404, {});

function cliente() {
  return {
    identidad: jest.fn().mockResolvedValue({
      nombre: 'tienda-prueba-2',
      origen: 'tienda',
      empresa: 'principal',
      permisos: ['catalogo', 'pedidos'],
    }),
    consultarPedido: jest.fn().mockRejectedValue(noExiste()),
    crearPedido: jest.fn((a: AltaPedidoWg) =>
      Promise.resolve(reservado(a.externalId, '2026-12-15 10:15:00').cuerpo),
    ),
  };
}
const autorizado = (c = cliente()) =>
  new ReservaWgPruebaHttp(c as never, huellaComercialAltaWg(alta()));

describe('ReservaWgPruebaHttp', () => {
  it('sin huella queda deshabilitado y no llama a WG', async () => {
    const c = cliente();
    const wg = new ReservaWgPruebaHttp(c as never, null);
    expect(wg.habilitado).toBe(false);
    await expect(wg.autorizar(alta())).rejects.toMatchObject({ status: 403 });
    await expect(wg.reservar(alta())).rejects.toMatchObject({ status: 403 });
    expect(c.identidad).not.toHaveBeenCalled();
    expect(c.crearPedido).not.toHaveBeenCalled();
  });

  it('envia un unico ALTA autorizado y devuelve la respuesta de WG', async () => {
    const c = cliente(),
      wg = autorizado(c);
    await wg.autorizar(alta());
    expect(await wg.reservar(alta())).toMatchObject({
      status: 200,
      cuerpo: { estado: 'reservado' },
    });
    expect(c.crearPedido).toHaveBeenCalledTimes(1);
    await expect(wg.autorizar(alta())).rejects.toMatchObject({
      response: { code: 'RESERVA_YA_ENVIADA' },
    });
    await expect(wg.reservar(alta())).rejects.toBeDefined();
    expect(c.crearPedido).toHaveBeenCalledTimes(1);
  });

  it('rechaza otro contenido, otra fecha no importa', async () => {
    const c = cliente(),
      wg = autorizado(c);
    await expect(wg.autorizar(alta(2))).rejects.toMatchObject({
      response: { code: 'RESERVA_NO_AUTORIZADA' },
    });
    await expect(
      wg.autorizar({ ...alta(), externalId: 'test-' + 'b'.repeat(32) }),
    ).rejects.toMatchObject({
      response: { code: 'RESERVA_NO_AUTORIZADA' },
    });
    await wg.autorizar({ ...alta(), fecha: '2026-12-15 11:00:00' });
    expect(c.identidad).toHaveBeenCalledTimes(1);
  });

  it('no reserva sin autorizar antes, ni con otro externalId', async () => {
    const c = cliente(),
      wg = autorizado(c);
    await expect(wg.reservar(alta())).rejects.toBeDefined();
    await wg.autorizar(alta());
    await expect(
      wg.reservar({ ...alta(), externalId: 'test-' + 'b'.repeat(32) }),
    ).rejects.toBeDefined();
    expect(c.crearPedido).not.toHaveBeenCalled();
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
  ])('identidad %j no es WG PRUEBA', async (yo) => {
    const c = cliente();
    c.identidad.mockResolvedValue(yo);
    await expect(autorizado(c).autorizar(alta())).rejects.toMatchObject({
      response: { code: 'ENTORNO_NO_ES_WG_PRUEBA' },
    });
    expect(c.consultarPedido).not.toHaveBeenCalled();
  });

  it.each([
    ['ya existe', () => Promise.resolve(reservado(EXTERNAL, null).cuerpo)],
    ['sin respuesta', () => Promise.reject(Error('timeout'))],
    [
      'historico',
      () =>
        Promise.reject(
          new WgApiError('definitivo', 'x', 404, {
            detalle: { caminoViejo: true },
          }),
        ),
    ],
    [
      'pago guardado',
      () =>
        Promise.reject(
          new WgApiError('pago_guardado', 'x', 404, {
            detalle: { pagoGuardado: true },
          }),
        ),
    ],
  ])('externalId %s: no envia', async (_, consulta) => {
    const c = cliente();
    c.consultarPedido.mockImplementation(consulta);
    const wg = autorizado(c);
    await expect(wg.autorizar(alta())).rejects.toMatchObject({ status: 409 });
    await expect(wg.reservar(alta())).rejects.toBeDefined();
    expect(c.crearPedido).not.toHaveBeenCalled();
  });

  it('timeout del POST: sin status para que quede incierto, sin reintento', async () => {
    const c = cliente();
    c.crearPedido.mockRejectedValue(
      new WgApiError('ambiguo', 'sin respuesta utilizable'),
    );
    const wg = autorizado(c);
    await wg.autorizar(alta());
    expect(await wg.reservar(alta())).toEqual({});
    expect(c.crearPedido).toHaveBeenCalledTimes(1);
  });

  it('error HTTP de WG conserva status y detalle', async () => {
    const c = cliente();
    c.crearPedido.mockRejectedValue(
      new WgApiError('definitivo', 'stock insuficiente', 422, {
        detalle: { noHay: true },
      }),
    );
    const wg = autorizado(c);
    await wg.autorizar(alta());
    expect(await wg.reservar(alta())).toEqual({
      status: 422,
      cuerpo: { detalle: { noHay: true } },
    });
  });
});
