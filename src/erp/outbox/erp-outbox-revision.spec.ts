import { ErpOutboxService } from './erp-outbox.service';
import { ErpOutbox } from './erp-outbox.entity';
import { Pedido } from '../../pedido/entities/pedido.entity';

describe('D1 pagos para revisión en outbox existente (persistencia simulada)', () => {
  function setup(pedido: any = null) {
    const rows: any[] = [];
    const manager = {
      findOne: jest.fn(async (entity, options) =>
        entity === Pedido
          ? pedido
          : rows.find((r) =>
              options.where.some((w) =>
                Object.entries(w).every(([k, v]) => r[k] === v),
              ),
            ),
      ),
      update: jest.fn(async () => ({ affected: 1 })),
      findOneBy: jest.fn(async (entity, where) =>
        entity === Pedido
          ? pedido
          : rows.find((r) =>
              Object.entries(where).every(([k, v]) => r[k] === v),
            ),
      ),
      create: jest.fn((_entity, row) => row),
      save: jest.fn(async (_entity, row) => {
        if (
          rows.some(
            (r) =>
              r.clave === row.clave ||
              (row.clave_pago && r.clave_pago === row.clave_pago),
          )
        )
          throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
        rows.push({ ...row, id: rows.length + 1 });
        return rows.at(-1);
      }),
    };
    const back = {
      transaction: jest.fn(async (work) => work(manager)),
      manager,
    };
    return { service: new ErpOutboxService(back as any), rows, manager };
  }
  const event = {
    medio: 'NAVE' as const,
    referencia: 'test-pago',
    operacion: 'test-operacion',
    importeCentavos: 10001,
    identidadVerificada: true,
  };

  it.each([null, { id: 7, erp_camino: 'NG' }])(
    'conserva evidencia sin aprobar, incluso sin pedido: %j',
    async (pedido) => {
      const { service, rows } = setup(pedido);
      const [one, two] = await Promise.all([
        service.registrarPagoEnRevision('test-pedido', event),
        service.registrarPagoEnRevision('test-pedido', event),
      ]);
      expect(one.id).toBe(two.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        estado: 'REVISION',
        pedido_id: pedido?.id ?? null,
        erp_camino: pedido?.erp_camino ?? null,
        payload: { tipo: 'COBRO', cuerpo: null, evento: event },
      });
    },
  );
  it('conserva una variante conflictiva sin sobrescribir ni duplicarla', async () => {
    const { service, rows } = setup();
    await service.registrarPagoEnRevision('test-pedido', event);
    const other = { ...event, importeCentavos: 10100 };
    await service.registrarPagoEnRevision('test-pedido', other);
    await service.registrarPagoEnRevision('test-pedido', other);
    expect(rows).toHaveLength(2);
    expect(rows[0].payload.evento.importeCentavos).toBe(10001);
    expect(rows[1]).toMatchObject({
      estado: 'REVISION',
      clave_pago: null,
      ultimo_motivo: 'pago_con_evidencia_conflictiva',
    });
  });
  it('no oculta errores de persistencia', async () => {
    const { service, manager } = setup();
    manager.save.mockRejectedValueOnce(new Error('back no disponible'));
    await expect(
      service.registrarPagoEnRevision('test-pedido', event),
    ).rejects.toThrow('back no disponible');
  });
  it('no permite confirmar por finalizar una fila sin cabecera', async () => {
    const { service } = setup();
    expect(
      await service.pedidoSiguePendiente({ pedido_id: null } as ErpOutbox),
    ).toBe(false);
  });

  it('un reintento C reconoce REVISION D1 sin rearmarla ni cobrar', async () => {
    const { service, rows } = setup({
      id: 7,
      external_id: 'test-pedido',
      erp_camino: 'WG',
      estado: 'PENDIENTE',
      metodo_pago: 'online',
      total: 100.01,
    });
    const pago = {
      ...event,
      tarjeta: 'debito' as const,
      moneda: 'ARS',
      importeOriginal: '100.01',
    };
    const first = await service.registrarPagoEnRevision('test-pedido', pago);
    const repeated = await service.registrarPago(7, pago);
    expect(repeated.id).toBe(first.id);
    expect(rows).toHaveLength(1);
    expect(repeated).toMatchObject({
      estado: 'REVISION',
      payload: { cuerpo: null },
    });
  });
  it('sin identidad estable conserva observaciones separadas, con moneda e importe', async () => {
    const { service, rows } = setup();
    const unknown = {
      ...event,
      referencia: null,
      operacion: null,
      importeCentavos: null,
      moneda: 'USD',
      importeOriginal: '10.00',
    };
    await service.registrarPagoEnRevision('test-pedido', unknown);
    await service.registrarPagoEnRevision('test-pedido', unknown);
    expect(rows).toHaveLength(2);
    expect(
      rows.every(
        (r) =>
          r.estado === 'REVISION' &&
          r.payload.cuerpo === null &&
          r.payload.evento.moneda === 'USD',
      ),
    ).toBe(true);
  });
  it.each(['ARS', 'USD'])(
    'un cambio real de importe/moneda %s queda en revisión',
    async (moneda) => {
      const { service, rows } = setup();
      await service.registrarPagoEnRevision('test-pedido', event);
      await service.registrarPagoEnRevision('test-pedido', {
        ...event,
        moneda,
        importeCentavos: moneda === 'ARS' ? 20000 : 10001,
      });
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({
        estado: 'REVISION',
        depende_de: rows[0].id,
      });
    },
  );

  it.each([
    ['NG', false, false, 'NG_RECHAZADO'],
    ['NG', true, false, 'REVISION'],
    ['NG', false, true, 'REVISION'],
    ['WG', false, false, 'WG'],
    ['WG', true, false, 'WG'],
    ['WG', false, true, 'REVISION'],
    ['WG', true, true, 'REVISION'],
  ])(
    'transferencia %s, SQL readonly=%s, mantenimiento=%s',
    async (camino, readonly, maintenance, expected) => {
      const original = { ...process.env };
      process.env.ERP_SOLO_LECTURA = String(readonly);
      process.env.TIENDA_MANTENIMIENTO = String(maintenance);
      try {
        const { service } = setup({
          id: 7,
          external_id: 'test-pedido',
          erp_camino: camino,
        });
        const revision = jest
          .spyOn(service, 'registrarPagoEnRevision')
          .mockResolvedValue({ estado: 'REVISION' } as any);
        const wg = jest
          .spyOn(service, 'registrarPago')
          .mockImplementation(async () => {
            if (camino === 'NG') throw new Error('Pedido WG requerido');
            return { estado: 'PENDIENTE' } as any;
          });
        if (expected === 'NG_RECHAZADO')
          await expect(
            service.registrarTransferencia(7, event),
          ).rejects.toThrow('WG requerido');
        else await service.registrarTransferencia(7, event);
        expect(revision).toHaveBeenCalledTimes(expected === 'REVISION' ? 1 : 0);
        expect(wg).toHaveBeenCalledTimes(expected !== 'REVISION' ? 1 : 0);
      } finally {
        process.env = original;
      }
    },
  );
});
