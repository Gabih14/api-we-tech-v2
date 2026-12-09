jest.mock('uuid', () => ({ v4: () => 'test-corte' }));
import { DataSource } from 'typeorm';
import { ErpDataSource } from './erp-data-source';
import {
  exigirComprasHabilitadas,
  exigirEscrituraErp,
} from './erp-write-policy';
import { ErpWriteGuard, rutaEscribeErp } from './erp-write.guard';
import { PedidoExpirationService } from '../pedido/pedido-expiration.service';
import { NgErpAdapter } from './ng-erp.adapter';
import { ColorsService } from '../colors/colors.service';
import { validateErpConfig } from './erp.config';
import { PedidoService } from '../pedido/pedido.service';

describe('D1 protección del corte (sin bases ni red)', () => {
  const original = { ...process.env };
  beforeEach(() => {
    delete process.env.TIENDA_MANTENIMIENTO;
    delete process.env.ERP_SOLO_LECTURA;
    delete process.env.WG_API_ACTIVA;
  });
  afterEach(() => {
    process.env = { ...original };
    jest.restoreAllMocks();
  });

  it('con defaults conserva NG y rechaza flags ambiguos', () => {
    expect(() => exigirComprasHabilitadas()).not.toThrow();
    expect(() => exigirEscrituraErp()).not.toThrow();
    for (const key of ['TIENDA_MANTENIMIENTO', 'ERP_SOLO_LECTURA']) {
      expect(() => validateErpConfig({ [key]: 'flase' })).toThrow();
    }
  });

  it.each(['TIENDA_MANTENIMIENTO', 'ERP_SOLO_LECTURA', 'WG_API_ACTIVA'])(
    '%s bloquea escrituras aunque WG_PAUSA sea false',
    (key) => {
      process.env[key] = 'true';
      process.env.WG_PAUSA = 'false';
      expect(() => exigirEscrituraErp()).toThrow();
      expect(() => exigirComprasHabilitadas()).toThrow();
    },
  );

  it.each([
    'UPDATE stk_existencia SET cantidad=0',
    'INSERT INTO vta_cobro VALUES (?)',
    'DELETE FROM vta_comprobante',
    'CALL rutina()',
    'WITH x AS (SELECT 1) DELETE FROM x',
    'SELECT 1; DELETE FROM stk_item',
    'SELECT 1 INTO OUTFILE ?',
    'SELECT * FROM stk_item FOR UPDATE',
    '/*!50000 UPDATE stk_item SET id=1 */',
    'TRUNCATE stk_item',
  ])('bloquea antes del driver: %s', async (sql) => {
    process.env.ERP_SOLO_LECTURA = 'true';
    const source = new ErpDataSource({ type: 'mysql' });
    const driverQuery = jest.fn();
    jest
      .spyOn(source.driver, 'createQueryRunner')
      .mockReturnValue({
        query: driverQuery,
        stream: driverQuery,
        release: jest.fn(),
      } as any);
    await expect(source.query(sql)).rejects.toThrow();
    expect(driverQuery).not.toHaveBeenCalled();
    expect(() => source.createQueryRunner().stream(sql)).toThrow();
  });

  it('permite lecturas ERP, rollback y escrituras back; sin bloqueo delega el SQL original', async () => {
    process.env.ERP_SOLO_LECTURA = 'true';
    for (const source of [
      new ErpDataSource({ type: 'mysql' }),
      new DataSource({ type: 'mysql', name: 'back' }),
    ]) {
      process.env.ERP_SOLO_LECTURA = 'true';
      const driverQuery = jest.fn().mockResolvedValue([]);
      jest
        .spyOn(source.driver, 'createQueryRunner')
        .mockReturnValue({
          query: driverQuery,
          stream: driverQuery,
          release: jest.fn(),
        } as any);
      const sql =
        source instanceof ErpDataSource
          ? 'SELECT cantidad FROM stk_existencia WHERE item=?'
          : 'INSERT INTO pedido VALUES (?)';
      await source.query(sql, ['test']);
      if (source instanceof ErpDataSource)
        expect(driverQuery).toHaveBeenCalledWith(sql, ['test'], undefined);
      else expect(driverQuery).toHaveBeenCalledWith(sql, ['test']);
      if (source instanceof ErpDataSource) {
        await source.query('ROLLBACK');
        process.env.ERP_SOLO_LECTURA = 'false';
        await source.query('UPDATE stk_existencia SET cantidad=?', [2]);
        expect(driverQuery).toHaveBeenLastCalledWith(
          'UPDATE stk_existencia SET cantidad=?',
          [2],
          undefined,
        );
      }
    }
  });

  it.each([
    '/stk-existencia/reservas/reconciliar',
    '/stk-existencia/comprometidos/sin-pedido/restaurar',
    '/vta-cobro',
    '/vta-comprobante-item',
    '/cnt-asiento',
    '/bas-moneda',
    '/admin/taxonomia/atributos',
    '/espera',
    '/colors',
  ])('protege HTTP administrativo %s antes del handler', (path) => {
    process.env.ERP_SOLO_LECTURA = 'true';
    expect(() =>
      new ErpWriteGuard().canActivate({
        switchToHttp: () => ({ getRequest: () => ({ method: 'POST', path }) }),
      } as any),
    ).toThrow();
  });

  it.each([
    '/cupones/usar',
    '/color-groups',
    '/delivery-config',
    '/vta-cliente/test/direccion-link',
    '/vta-cliente/consulta',
    '/colors/migrate-legacy',
    '/colors/legacy/1/TEST',
    '/admin/taxonomia/arboles/X/atributos/preview',
  ])('conserva operaciones back o de consulta %s', (path) => {
    expect(rutaEscribeErp('POST', path)).toBe(false);
  });

  it('desactivar un puente de color sólo escribe back y no queda bloqueado', () => {
    expect(rutaEscribeErp('DELETE', '/colors/TEST')).toBe(false);
    expect(rutaEscribeErp('DELETE', '/colors/TEST/items/ITEM')).toBe(true);
  });

  it('crons y run directo no leen ni modifican pedidos/ERP durante bloqueo', async () => {
    process.env.ERP_SOLO_LECTURA = 'true';
    const find = jest.fn();
    const resolver = jest.fn();
    const service = new PedidoExpirationService(
      { find } as any,
      { resolver } as any,
      {} as any,
    );
    expect(await service.run()).toEqual({ expirados: 0, total: 0, fallos: 0 });
    await service.scheduledTransferApproval();
    await service.scheduledStockReconciliation();
    expect(find).not.toHaveBeenCalled();
    expect(resolver).not.toHaveBeenCalled();
  });

  it('servicios NG y operación mixta de colores fallan antes de efectos parciales', async () => {
    process.env.ERP_SOLO_LECTURA = 'true';
    const write = jest.fn();
    const adapter = new NgErpAdapter(
      {} as any,
      { reservarStockLote: write } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(() => adapter.crearPedido([], { externalId: 'test' })).toThrow();
    expect(write).not.toHaveBeenCalled();
    const repo = { save: write, findOne: write };
    const colors = Reflect.construct(
      ColorsService,
      Array(6).fill(repo),
    ) as ColorsService;
    await expect(colors.create({} as any)).rejects.toThrow();
    await expect(colors.update('test', {} as any)).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
  });

  it('aprobación manual NG conserva escritura local; WG no admite ese atajo', async () => {
    process.env.ERP_SOLO_LECTURA = 'true';
    const pedido = { erp_camino: 'NG', estado: 'PENDIENTE' };
    const local = {
      findOne: jest.fn().mockResolvedValue(pedido),
      save: jest.fn(async (value) => value),
    };
    const repo = {
      manager: {
        transaction: async (work) => work({ getRepository: () => local }),
      },
    };
    const service = Reflect.construct(PedidoService, [repo]) as PedidoService;
    expect((await service.aprobarManual('test')).pedido.estado).toBe(
      'APROBADO_MANUAL',
    );
    expect(local.save).toHaveBeenCalledTimes(1);
    local.findOne.mockResolvedValue({ erp_camino: 'WG', estado: 'PENDIENTE' });
    await expect(service.aprobarManual('test')).rejects.toThrow('WG');
    expect(local.save).toHaveBeenCalledTimes(1);
  });
});
