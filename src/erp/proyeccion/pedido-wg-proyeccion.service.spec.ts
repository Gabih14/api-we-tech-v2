import { PedidoWgProyeccionService } from './pedido-wg-proyeccion.service';
import { PedidoWgProyeccion } from './pedido-wg-proyeccion.entity';

describe('D2.2A persistencia local (doble de back, sin red)', () => {
  function setup(camino = 'WG') {
    const pedido = {
      id: 7,
      external_id: 'test-proyeccion',
      erp_camino: camino,
    };
    let fila: any = null;
    const manager = {
      findOne: jest.fn(async () => pedido),
      count: jest.fn(async () => 1),
      findOneBy: jest.fn(async () => fila && structuredClone(fila)),
      create: jest.fn((_type, data) => ({
        ultima_valida: null,
        valida_en_ms: null,
        error: null,
        error_en_ms: null,
        observacion: null,
        ...data,
      })),
      save: jest.fn(async (_type, data) => {
        fila = structuredClone(data);
        return data;
      }),
      update: jest.fn(async (_type, _where, data) => {
        Object.assign(fila, structuredClone(data));
        return { affected: 1 };
      }),
      query: jest.fn(async () => [{ ahora: '1796900000123' }]),
    };
    const back = { transaction: jest.fn(async (work) => work(manager)) };
    return {
      service: new PedidoWgProyeccionService(back as any),
      manager,
      pedido,
    };
  }
  const raw = {
    pedido: { id: 12, origen: 'tienda', externalId: 'test-proyeccion' },
    estado: 'reservado',
    factura: null,
    saldo: '123.4500',
  };

  it('registra sólo la proyección y devuelve un intento estable, sin HTTP', async () => {
    const { service, manager } = setup();
    const intento = await service.iniciar(7, 'PEDIDO');
    expect(intento).toMatchObject({
      pedidoId: 7,
      fuente: 'PEDIDO',
      secuencia: '1',
    });
    expect(manager.save).toHaveBeenCalledWith(
      PedidoWgProyeccion,
      expect.objectContaining({ external_id: 'test-proyeccion' }),
    );
    await expect(
      service.registrarRespuesta(intento, { status: 200, cuerpo: raw }),
    ).resolves.toMatchObject({ aplicada: true, motivo: 'VALIDA' });
    expect(
      manager.update.mock.calls.every((args) => args[0] === PedidoWgProyeccion),
    ).toBe(true);
  });
  it.each(['NG', 'otro'])(
    'no crea ni modifica proyección de camino %s',
    async (camino) => {
      const { service, manager } = setup(camino);
      await expect(service.iniciar(7, 'PEDIDO')).rejects.toThrow('exclusiva');
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    },
  );
  it('rechaza externalId ambiguo antes de guardar', async () => {
    const { service, manager } = setup();
    manager.count.mockResolvedValue(2);
    await expect(service.iniciar(7, 'PEDIDO')).rejects.toThrow('ambiguo');
    expect(manager.save).not.toHaveBeenCalled();
  });
  it('elimina errores/cuerpos privados de la evidencia HTTP fallida', async () => {
    const { service } = setup();
    const intento = await service.iniciar(7, 'PEDIDO');
    await service.registrarRespuesta(intento, {
      status: 500,
      cuerpo: { token: 'secret-test', cliente: 'private-test' },
    });
    const result = await service.consultar(7, 'PEDIDO');
    expect(result!.fila.error).toEqual({ codigo: 'HTTP', http: 500 });
    expect(JSON.stringify(result)).not.toMatch(/secret-test|private-test/);
  });
  it('mantiene el último resultado válido al registrar un error posterior', async () => {
    const { service } = setup();
    await service.registrarRespuesta(await service.iniciar(7, 'PEDIDO'), {
      status: 200,
      cuerpo: raw,
    });
    const antes = (await service.consultar(7, 'PEDIDO'))!.fila;
    await service.registrarError(await service.iniciar(7, 'PEDIDO'), {
      codigo: 'RED',
      detalle: 'secret-test',
    } as any);
    const despues = (await service.consultar(7, 'PEDIDO'))!;
    expect(despues.fila.ultima_valida).toEqual(antes.ultima_valida);
    expect(despues.fila.valida_en_ms).toBe(antes.valida_en_ms);
    expect(despues.fila.error).toEqual({ codigo: 'RED' });
    expect(despues.antiguedadUltimaValidaMs).toBe('0');
  });
  it('datos en revisión no reemplazan un resultado válido', async () => {
    const { service } = setup();
    await service.registrarRespuesta(await service.iniciar(7, 'PEDIDO'), {
      status: 200,
      cuerpo: raw,
    });
    await service.registrarRespuesta(await service.iniciar(7, 'PEDIDO'), {
      status: 200,
      cuerpo: { ...raw, aDevolver: '123.4500' },
    });
    const { fila } = (await service.consultar(7, 'PEDIDO'))!;
    expect(fila.estado).toBe('REVISION');
    expect(fila.observacion).toMatchObject({
      dato: {
        devolucion: {
          aDevolver: { estado: 'NO_CONFIRMADO', decimalObservado: '123.4500' },
        },
      },
    });
    expect(fila.ultima_valida).toMatchObject({
      dato: { devolucion: { aDevolver: { estado: 'AUSENTE' } } },
    });
  });
  it('un histórico remoto queda en revisión y nunca como última válida WG', async () => {
    const { service } = setup();
    await service.registrarRespuesta(await service.iniciar(7, 'PEDIDO'), {
      status: 200,
      cuerpo: { ...raw, caminoViejo: true },
    });
    const { fila } = (await service.consultar(7, 'PEDIDO'))!;
    expect(fila.estado).toBe('REVISION');
    expect(fila.error?.codigo).toBe('HISTORICO_REMOTO');
    expect(fila.ultima_valida).toBeNull();
  });
  it('respuestas e incluso errores atrasados no cambian el intento nuevo', async () => {
    const { service, manager } = setup();
    const viejo = await service.iniciar(7, 'PEDIDO');
    const nuevo = await service.iniciar(7, 'PEDIDO');
    await expect(
      service.registrarRespuesta(viejo, { status: 200, cuerpo: raw }),
    ).resolves.toEqual({ aplicada: false, motivo: 'ATRASADA' });
    await expect(
      service.registrarError(viejo, { codigo: 'RED' }),
    ).resolves.toEqual({ aplicada: false, motivo: 'ATRASADA' });
    expect(manager.update).not.toHaveBeenCalled();
    await service.registrarRespuesta(nuevo, { status: 200, cuerpo: raw });
  });
  it('la repetición exacta es idempotente; un resultado distinto no sobrescribe', async () => {
    const { service, manager } = setup();
    const intento = await service.iniciar(7, 'PEDIDO');
    await service.registrarRespuesta(intento, { status: 200, cuerpo: raw });
    await expect(
      service.registrarRespuesta(intento, { status: 200, cuerpo: raw }),
    ).resolves.toEqual({ aplicada: false, motivo: 'REPETIDA' });
    await expect(
      service.registrarRespuesta(intento, {
        status: 200,
        cuerpo: { ...raw, saldo: '0.00' },
      }),
    ).rejects.toThrow('otro resultado');
    expect(manager.update).toHaveBeenCalledTimes(1);
  });
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rechaza pedidoId inválido %j',
    async (id) => {
      const { service, manager } = setup();
      await expect(service.iniciar(id, 'PEDIDO')).rejects.toThrow();
      expect(manager.findOne).not.toHaveBeenCalled();
    },
  );
  it('rechaza fuentes, tickets y errores no permitidos', async () => {
    const { service } = setup();
    await expect(service.iniciar(7, 'OTRA' as any)).rejects.toThrow();
    const intento = await service.iniciar(7, 'PEDIDO');
    await expect(
      service.registrarRespuesta({ ...intento, token: 'bad' }, {}),
    ).rejects.toThrow();
    expect(() =>
      service.registrarError(intento, { codigo: 'secret-test' } as any),
    ).toThrow();
    expect(() =>
      service.registrarError(intento, { codigo: 'HTTP', http: 999 }),
    ).toThrow();
  });
});
