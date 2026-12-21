import { CheckoutWgNaveVerificacionService } from './nave-verificacion.service';
import { AdaptadorVerificacionNaveSandbox } from './nave-sandbox.adapter';
import { NaveSandboxDeshabilitado } from './nave-sandbox.port';
import { createHash } from 'node:crypto';

const ID = '11111111-1111-4111-8111-111111111111';
const EXTERNAL = 'test-' + 'a'.repeat(32);
function setup() {
  let row: any = {
    id: ID,
    external_id: EXTERNAL,
    pedido_id: 1,
    total_centavos: '10001',
    cotizacion: {
      alcance: 'PRESUPUESTO_V3',
      alta: { pago: { medio: 'NAVE' } },
    },
    pago: { operacion: 'preparacion-ficticia', referencia: 'request-test' },
    reserva: { venceEnMs: String(Date.now() + 60000) },
  };
  let camino = 'WG',
    queue = Promise.resolve();
  const manager = {
    findOne: jest.fn(async (_type, opts) =>
      opts.where.ambito_hash &&
      opts.where.ambito_hash !==
        createHash('sha256')
          .update(JSON.stringify(['titular-checkout-wg', 'owner-fixture']))
          .digest('hex')
        ? null
        : structuredClone(row),
    ),
    save: jest.fn(async (_t, value) => {
      row = structuredClone(value);
      return value;
    }),
    query: jest.fn(async (sql: string) =>
      sql.includes('FROM pedido')
        ? [
            {
              id: 1,
              external_id: EXTERNAL,
              erp_camino: camino,
              total_wg_centavos: '10001',
            },
          ]
        : [{ ahora: String(Date.now()) }],
    ),
  };
  const back = {
    transaction: jest.fn(async (_isolation, work) => {
      const previous = queue;
      let release!: () => void;
      queue = new Promise((r) => {
        release = r;
      });
      await previous;
      try {
        return await work(manager);
      } finally {
        release();
      }
    }),
  };
  const aviso = {
    intentoId: ID,
    solicitudId: 'request-test',
    pagoId: 'payment-test',
  };
  const response = () => ({
    pagoId: aviso.pagoId,
    solicitudId: aviso.solicitudId,
    externalId: EXTERNAL,
    comercioId: 'comercio-fixture',
    posId: 'pos-fixture',
    estado: 'APROBADO',
    importeCentavos: '10001',
    moneda: 'ARS',
    tarjeta: 'credito',
  });
  const port = {
    contratoConfirmado: true,
    comercioId: 'comercio-fixture',
    posId: 'pos-fixture',
    autenticarNotificacion: jest.fn(async () => aviso),
    consultarPago: jest.fn(async () => response()),
  };
  const pagos = {
    registrarVerificado: jest.fn(async () => ({
      id: 'b'.repeat(64),
      estado: 'PENDIENTE_WG',
    })),
  };
  const adapter = new AdaptadorVerificacionNaveSandbox(port);
  return {
    service: new CheckoutWgNaveVerificacionService(
      back as never,
      pagos as never,
      adapter,
    ),
    back,
    manager,
    port,
    pagos,
    response,
    row: () => row,
    change: (patch: any) => {
      row = { ...row, ...patch };
    },
    camino: (v: string) => {
      camino = v;
    },
  };
}

describe('Nave sandbox aislado: verificacion antes de ACK, sin HTTP real', () => {
  it('el puerto predeterminado bloquea antes de leer o escribir', async () => {
    const e = setup(),
      service = new CheckoutWgNaveVerificacionService(
        e.back as never,
        e.pagos as never,
        new AdaptadorVerificacionNaveSandbox(new NaveSandboxDeshabilitado()),
      );
    await expect(service.procesarNotificacion({}, {})).rejects.toMatchObject({
      status: 503,
    });
    expect(e.back.transaction).not.toHaveBeenCalled();
  });
  it('no confia en un body APPROVED ni en una notificacion no autenticada', async () => {
    const e = setup();
    e.port.autenticarNotificacion.mockRejectedValueOnce(
      new Error('synthetic-secret-not-for-logs'),
    );
    await expect(
      e.service.procesarNotificacion({ status: 'APPROVED', amount: 10001 }, {}),
    ).rejects.toMatchObject({ status: 401 });
    expect(e.back.transaction).not.toHaveBeenCalled();
    expect(e.pagos.registrarVerificado).not.toHaveBeenCalled();
  });
  it.each(['NG', 'SIN_PEDIDO', 'OTRA_SOLICITUD'])(
    'rechaza correlacion %s antes de consultar Nave',
    async (mode) => {
      const e = setup();
      if (mode === 'NG') e.camino('NG');
      if (mode === 'SIN_PEDIDO') e.change({ pedido_id: null });
      if (mode === 'OTRA_SOLICITUD')
        e.change({ pago: { operacion: 'op', referencia: 'other' } });
      await expect(
        e.service.procesarNotificacion({}, {}),
      ).rejects.toMatchObject({ status: 404 });
      expect(e.port.consultarPago).not.toHaveBeenCalled();
      expect(e.pagos.registrarVerificado).not.toHaveBeenCalled();
    },
  );
  it('no retorna ACK hasta que el ingreso financiero termina', async () => {
    const e = setup();
    let resolve!: (v: any) => void;
    e.pagos.registrarVerificado.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    let finished = false;
    const result = e.service.procesarNotificacion({}, {}).then((r) => {
      finished = true;
      return r;
    });
    while (!resolve) await new Promise((r) => setImmediate(r));
    expect(finished).toBe(false);
    resolve({ id: 'b'.repeat(64), estado: 'PENDIENTE_WG' });
    await expect(result).resolves.toMatchObject({
      ack: true,
      estado: 'VERIFICADO',
    });
    expect(e.pagos.registrarVerificado).toHaveBeenCalledWith(
      expect.objectContaining({
        importeCentavos: '10001',
        operacion: expect.stringMatching(/^[a-f0-9]{64}$/),
        operacionPreparacion: 'preparacion-ficticia',
      }),
    );
  });
  it('conserva la consulta pendiente si falla persistir los fondos; no ACK', async () => {
    const e = setup();
    e.pagos.registrarVerificado.mockRejectedValueOnce(
      new Error('COMMIT_NO_CONFIRMADO'),
    );
    await expect(e.service.procesarNotificacion({}, {})).rejects.toThrow(
      'COMMIT_NO_CONFIRMADO',
    );
    expect(Object.values(e.row().pago.verificacionesNave)[0]).toMatchObject({
      estado: 'INCIERTO',
      fondosVerificados: false,
    });
  });
  it.each(['PENDIENTE', 'DESCONOCIDO', 'RECHAZADO'])(
    'persiste %s sin inventar dinero acreditado',
    async (estado) => {
      const e = setup();
      e.port.consultarPago.mockResolvedValueOnce({ ...e.response(), estado });
      expect((await e.service.procesarNotificacion({}, {})).ack).toBe(false);
      expect(e.pagos.registrarVerificado).not.toHaveBeenCalled();
      expect(Object.keys(e.row().pago.verificacionesNave)).toHaveLength(1);
    },
  );
  it('un timeout queda durable e incierto', async () => {
    const e = setup();
    e.port.consultarPago.mockRejectedValueOnce(new Error('timeout'));
    await expect(e.service.procesarNotificacion({}, {})).resolves.toMatchObject(
      { ack: false, estado: 'INCIERTO' },
    );
    expect(e.pagos.registrarVerificado).not.toHaveBeenCalled();
  });
  it('reconcilia por referencia persistida sin reutilizar un body ni autenticar otra notificacion', async () => {
    const e = setup();
    e.port.consultarPago.mockRejectedValueOnce(new Error('timeout'));
    await e.service.procesarNotificacion({}, {});
    await expect(
      e.service.reconciliar('otro-owner', ID, 'payment-test'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      e.service.reconciliar('owner-fixture', ID, 'payment-test'),
    ).resolves.toMatchObject({ ack: true });
    expect(e.port.autenticarNotificacion).toHaveBeenCalledTimes(1);
  });
  it.each(['posId', 'comercioId', 'pagoId', 'solicitudId', 'externalId'])(
    'no atribuye fondos de otro %s',
    async (field) => {
      const e = setup();
      e.port.consultarPago.mockResolvedValueOnce({
        ...e.response(),
        [field]: 'OTRO',
      });
      await expect(
        e.service.procesarNotificacion({}, {}),
      ).resolves.toMatchObject({ ack: false, estado: 'REVISION' });
      expect(e.pagos.registrarVerificado).not.toHaveBeenCalled();
    },
  );
  it.each([100.1, '100.5', null, '0', '1'.repeat(33)])(
    'no redondea importe invalido %s',
    async (importe) => {
      const e = setup();
      e.port.consultarPago.mockResolvedValueOnce({
        ...e.response(),
        importeCentavos: importe,
      } as never);
      expect((await e.service.procesarNotificacion({}, {})).ack).toBe(false);
      expect(e.pagos.registrarVerificado).not.toHaveBeenCalled();
    },
  );
  it('conserva fondos verificados con importe diferente en revision V5', async () => {
    const e = setup();
    e.port.consultarPago.mockResolvedValueOnce({
      ...e.response(),
      importeCentavos: '9999',
    });
    e.pagos.registrarVerificado.mockResolvedValueOnce({
      id: 'b'.repeat(64),
      estado: 'REVISION',
    });
    await expect(e.service.procesarNotificacion({}, {})).resolves.toMatchObject(
      { ack: true, estado: 'REVISION' },
    );
    expect(e.pagos.registrarVerificado).toHaveBeenCalledWith(
      expect.objectContaining({ importeCentavos: '9999' }),
    );
    expect(e.pagos.registrarVerificado).toHaveBeenCalledWith(
      expect.objectContaining({ revisionVerificacion: 'IMPORTE_NO_COINCIDE' }),
    );
  });
  it('pago tardio usa la preparacion original y no pide otra reserva', async () => {
    const e = setup();
    e.change({ reserva: { venceEnMs: '1' } });
    await e.service.procesarNotificacion({}, {});
    expect(e.pagos.registrarVerificado).toHaveBeenCalledWith(
      expect.objectContaining({ fueraDeTermino: true }),
    );
  });
  it('notificacion atrasada pendiente no borra una verificacion durable', async () => {
    const e = setup();
    await e.service.procesarNotificacion({}, {});
    e.port.consultarPago.mockResolvedValueOnce({
      ...e.response(),
      estado: 'PENDIENTE',
    });
    await expect(e.service.procesarNotificacion({}, {})).resolves.toMatchObject(
      { ack: true, estado: 'VERIFICADO' },
    );
    expect(e.pagos.registrarVerificado).toHaveBeenCalledTimes(1);
  });
  it('duplicados conservan una identidad financiera; V5 arbitra su UNIQUE', async () => {
    const e = setup();
    const result = await Promise.all(
      Array.from({ length: 16 }, () => e.service.procesarNotificacion({}, {})),
    );
    expect(result.every((r) => r.ack)).toBe(true);
    expect(
      new Set(
        e.pagos.registrarVerificado.mock.calls.map(
          (c) => (c as any)[0].operacion,
        ),
      ).size,
    ).toBe(1);
    expect(Object.keys(e.row().pago.verificacionesNave)).toHaveLength(1);
  });
});
