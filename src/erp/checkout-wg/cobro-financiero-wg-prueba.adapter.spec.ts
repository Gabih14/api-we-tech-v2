import { CobroFinancieroWgPrueba } from './cobro-financiero-wg-prueba.adapter';
import type { CobroWg } from '../wg/wg-payment';
import { WgApiError } from '../wg/wg-api-error';

const EXT = 'test-' + 'a'.repeat(32);
const cuerpo = (): CobroWg => ({
  medio: 'NAVE',
  tarjeta: 'credito',
  importe: '100.01',
  operacion: 'test-op-1',
});
const pedido = () => ({
  pedido: { id: 7, origen: 'tienda', externalId: EXT },
  estado: 'reservado',
});
const cliente = () => ({
  identidad: jest.fn().mockResolvedValue({
    nombre: 'tienda-prueba',
    origen: 'tienda',
    permisos: ['pedidos'],
  }),
  consultarPedido: jest.fn().mockResolvedValue(pedido()),
  registrarCobro: jest
    .fn<Promise<unknown>, [string, CobroWg]>()
    .mockResolvedValue(pedido()),
});

describe('Cobro WG PRUEBA: cliente exclusivamente simulado', () => {
  it.each(['', 'x'.repeat(65), 'test/op'])(
    'rechaza operacion no despachable %s',
    async (operacion) => {
      const c = cliente();
      await expect(
        new CobroFinancieroWgPrueba(c, true).enviar(EXT, {
          ...cuerpo(),
          operacion,
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(c.identidad).not.toHaveBeenCalled();
    },
  );
  it('conserva transferencia y centavos como texto exacto', async () => {
    const c = cliente();
    const body: CobroWg = {
      medio: 'TRANSFERENCIA',
      importe: '9007199254740993.01',
      operacion: 'test-transferencia',
    };
    await new CobroFinancieroWgPrueba(c, true).enviar(EXT, body);
    expect(c.registrarCobro).toHaveBeenCalledWith(EXT, body);
    expect(c.registrarCobro.mock.calls[0][1].importe).toBe(
      '9007199254740993.01',
    );
  });
  it('no agrega datos ajenos al contrato', async () => {
    const c = cliente();
    await expect(
      new CobroFinancieroWgPrueba(c, true).enviar(EXT, {
        ...cuerpo(),
        token: 'FICTICIO',
      } as CobroWg),
    ).rejects.toMatchObject({ status: 403 });
    expect(c.identidad).not.toHaveBeenCalled();
  });
  it('fallo de /yo impide consultar o enviar', async () => {
    const c = cliente();
    c.identidad.mockRejectedValue(Error('timeout ficticio'));
    await expect(
      new CobroFinancieroWgPrueba(c, true).enviar(EXT, cuerpo()),
    ).rejects.toThrow('Identidad WG PRUEBA no verificada');
    expect(c.consultarPedido).not.toHaveBeenCalled();
    expect(c.registrarCobro).not.toHaveBeenCalled();
  });
  it('esta cerrado por defecto y no inicia ni /yo', async () => {
    const c = cliente(),
      adapter = new CobroFinancieroWgPrueba(c);
    await expect(adapter.enviar(EXT, cuerpo())).rejects.toMatchObject({
      status: 403,
    });
    await expect(adapter.consultar(EXT, 'test-op-1')).rejects.toMatchObject({
      status: 403,
    });
    expect(c.identidad).not.toHaveBeenCalled();
    expect(c.registrarCobro).not.toHaveBeenCalled();
  });
  it.each([
    { nombre: 'tienda', origen: 'tienda', permisos: ['pedidos'] },
    { nombre: 'tienda-prueba', origen: 'otro', permisos: ['pedidos'] },
    { nombre: 'tienda-prueba', origen: 'tienda', permisos: [] },
    null,
  ])('rechaza identidad sin confirmar PRUEBA: %j', async (yo) => {
    const c = cliente();
    c.identidad.mockResolvedValue(yo);
    await expect(
      new CobroFinancieroWgPrueba(c, true).enviar(EXT, cuerpo()),
    ).rejects.toMatchObject({ status: 403 });
    expect(c.consultarPedido).not.toHaveBeenCalled();
    expect(c.registrarCobro).not.toHaveBeenCalled();
  });
  it.each(['ng-1', 'test-../otro', 'test-' + 'a'.repeat(31)])(
    'rechaza externalId %s',
    async (id) => {
      const c = cliente();
      await expect(
        new CobroFinancieroWgPrueba(c, true).enviar(id, cuerpo()),
      ).rejects.toMatchObject({ status: 403 });
      expect(c.identidad).not.toHaveBeenCalled();
    },
  );
  it.each(['0.00', '100.001', '1e2', '-1.00', 100.01, null])(
    'rechaza importe %j antes de /yo',
    async (importe) => {
      const c = cliente();
      await expect(
        new CobroFinancieroWgPrueba(c, true).enviar(EXT, {
          ...cuerpo(),
          importe,
        } as CobroWg),
      ).rejects.toMatchObject({ status: 403 });
      expect(c.identidad).not.toHaveBeenCalled();
    },
  );
  it('repite /yo en recuperacion y no inventa consulta por operacion', async () => {
    const c = cliente(),
      adapter = new CobroFinancieroWgPrueba(c, true);
    const original = cuerpo();
    expect(await adapter.enviar(EXT, original)).toEqual({
      status: 200,
      cuerpo: pedido(),
    });
    expect(c.registrarCobro).toHaveBeenCalledWith(EXT, original);
    await adapter.consultar(EXT, original.operacion);
    expect(c.identidad).toHaveBeenCalledTimes(2);
    expect(c.consultarPedido.mock.calls).toEqual([[EXT], [EXT]]);
    expect(original).toEqual(cuerpo());
    c.identidad.mockResolvedValue({
      nombre: 'tienda',
      origen: 'tienda',
      permisos: ['pedidos'],
    });
    await expect(
      adapter.consultar(EXT, original.operacion),
    ).rejects.toMatchObject({ status: 403 });
    expect(c.consultarPedido).toHaveBeenCalledTimes(2);
  });
  it.each([
    { ...pedido(), caminoViejo: true },
    {
      ...pedido(),
      pedido: { ...pedido().pedido, externalId: 'test-' + 'b'.repeat(32) },
    },
    {},
  ])(
    'no escribe sobre historico, otra identidad ni respuesta invalida',
    async (raw) => {
      const c = cliente();
      c.consultarPedido.mockResolvedValue(raw);
      await new CobroFinancieroWgPrueba(c, true).enviar(EXT, cuerpo());
      expect(c.registrarCobro).not.toHaveBeenCalled();
    },
  );
  it('404 en preconsulta nunca crea pedido ni envia cobro', async () => {
    const c = cliente();
    c.consultarPedido.mockRejectedValue(
      new WgApiError('definitivo', 'ficticio', 404, {}),
    );
    expect(
      await new CobroFinancieroWgPrueba(c, true).enviar(EXT, cuerpo()),
    ).toEqual({ status: 404, cuerpo: {} });
    expect(c.registrarCobro).not.toHaveBeenCalled();
  });
  it('timeout no expone excepcion ni presupone que no se guardo', async () => {
    const c = cliente();
    c.registrarCobro.mockRejectedValue(Error('detalle privado ficticio'));
    expect(
      await new CobroFinancieroWgPrueba(c, true).enviar(EXT, cuerpo()),
    ).toEqual({});
    expect(c.registrarCobro).toHaveBeenCalledTimes(1);
  });
});
