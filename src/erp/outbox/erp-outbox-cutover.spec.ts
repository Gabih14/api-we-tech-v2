import { ConfigService } from '@nestjs/config';
import { ErpOutboxWorker } from './erp-outbox.worker';

describe('D1 worker sin efectos sobre históricos o pagos ambiguos', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });
  function setup(respuesta: any, accion = 'CONCILIAR') {
    const op = {
      id: 1,
      pedido_id: 2,
      external_id: 'test',
      tipo: 'COBRO',
      accion,
      intentos: 1,
      payload: {
        tipo: 'COBRO',
        cuerpo: {},
        evento: { importeCentavos: 10000 },
      },
    };
    const outbox = {
      reclamar: jest.fn().mockResolvedValueOnce(op).mockResolvedValue(null),
      finalizar: jest.fn(),
      pedidoSiguePendiente: jest.fn().mockResolvedValue(true),
      renovar: jest.fn().mockResolvedValue(true),
    };
    const wg = {
      consultarPedido: jest.fn().mockResolvedValue(respuesta),
      registrarCobro: jest.fn().mockResolvedValue(respuesta),
    };
    return {
      outbox,
      wg,
      worker: new ErpOutboxWorker(
        outbox as any,
        wg as any,
        new ConfigService({ WG_DESPACHO_ACTIVO: 'true', WG_PAUSA: 'false' }),
      ),
    };
  }
  it('mantenimiento impide reclamos y llamadas aunque el despacho esté encendido', async () => {
    process.env.TIENDA_MANTENIMIENTO = 'true';
    const { worker, outbox, wg } = setup({});
    await worker.ejecutar();
    expect(outbox.reclamar).not.toHaveBeenCalled();
    expect(wg.consultarPedido).not.toHaveBeenCalled();
  });
  it.each(['CONCILIAR', 'ENVIAR'])(
    'histórico en %s queda en revisión sin confirmar',
    async (accion) => {
      const { worker, outbox } = setup(
        { caminoViejo: true, estado: 'facturado' },
        accion,
      );
      await worker.ejecutar();
      expect(outbox.finalizar).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          estado: 'REVISION',
          motivo: 'historico_solo_consulta',
        }),
      );
      expect(outbox.finalizar.mock.calls[0][1].confirmarPedido).not.toBe(true);
    },
  );
  it('saldo cero sin correspondencia de nuestra operación no aprueba el pedido', async () => {
    const { worker, outbox, wg } = setup({
      estado: 'facturado',
      saldo: '0.00',
      factura: { total: '100.00', comprobante: 'X test' },
      cobro: { numero: 'test' },
    });
    await worker.ejecutar();
    expect(outbox.finalizar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ estado: 'REVISION', confirmarPedido: false }),
    );
    expect(wg.registrarCobro).not.toHaveBeenCalled();
  });
});
