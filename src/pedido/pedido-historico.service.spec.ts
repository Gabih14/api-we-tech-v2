import { PedidoHistoricoService } from './pedido-historico.service';
import { WgApiError } from '../erp/wg/wg-api-error';
import { WgErpAdapter } from '../erp/wg/wg-erp.adapter';

describe('D1 históricos de sólo consulta', () => {
  const local = {
    id: 1,
    external_id: 'test-historico',
    erp_camino: 'NG',
    estado: 'APROBADO',
  };
  const repo = { findOneBy: jest.fn(), save: jest.fn() };
  const wg = {
    consultarPedido: jest.fn(),
    crearPedido: jest.fn(),
    registrarCobro: jest.fn(),
  };
  beforeEach(() => {
    jest.clearAllMocks();
    repo.findOneBy.mockResolvedValue({ ...local });
  });
  const service = new PedidoHistoricoService(repo as any, wg as any);

  it('consulta factura vigente sin cambiar camino ni estado local ni exponer cliente', async () => {
    wg.consultarPedido.mockResolvedValue({
      externalId: local.external_id,
      caminoViejo: true,
      estado: 'facturado',
      factura: {
        tipo: 'FB',
        comprobante: 'B test',
        total: '100.01',
        cliente: 'privado',
      },
      saldo: '0.00',
      reemplazaA: { tipo: 'FX', comprobante: 'X test' },
    });
    const result = await service.consultar(local.external_id);
    expect(result).toMatchObject({
      consulta: 'HISTORICO',
      estadoLocal: 'APROBADO',
      factura: { tipo: 'FB' },
      saldo: '0.00',
    });
    expect(result.factura).not.toHaveProperty('cliente');
    expect(repo.save).not.toHaveBeenCalled();
    expect(wg.crearPedido).not.toHaveBeenCalled();
    expect(local.erp_camino).toBe('NG');
  });
  it('404 real mantiene la vista local y no recrea', async () => {
    wg.consultarPedido.mockRejectedValue(
      new WgApiError('definitivo', 'recurso inexistente', 404),
    );
    expect(await service.consultar(local.external_id)).toEqual({
      consulta: 'NO_ENCONTRADO_EN_WG',
      estadoLocal: 'APROBADO',
    });
    expect(wg.crearPedido).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });
  it.each([
    new WgApiError('configuracion', 'credencial rechazada', 401),
    new WgApiError('configuracion', 'acceso denegado', 403),
    new WgApiError('recuperable', 'red'),
    new WgApiError('definitivo', 'base sin pedidos disponibles', 404),
  ])('error %s no equivale a histórico ausente', async (error) => {
    wg.consultarPedido.mockRejectedValue(error);
    await expect(service.consultar(local.external_id)).rejects.toMatchObject({
      status: 503,
    });
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('marca no confirmada no altera el estado', async () => {
    wg.consultarPedido.mockResolvedValue({
      caminoViejo: false,
      estado: 'cancelado',
    });
    expect(await service.consultar(local.external_id)).toEqual({
      consulta: 'REQUIERE_REVISION',
      estadoLocal: 'APROBADO',
    });
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('un histórico remoto impide POST de alta y cobro', async () => {
    const body = {
      caminoViejo: true,
      estado: 'facturado',
      pedido: { origen: 'tienda', externalId: local.external_id },
      saldo: '0.00',
    };
    const client = {
      consultarPedido: jest.fn().mockResolvedValue(body),
      crearPedido: jest.fn(),
      registrarCobro: jest.fn(),
    };
    const adapter = new WgErpAdapter(client as any);
    expect(await adapter.consultarPedido(local.external_id)).toMatchObject({
      caminoViejo: true,
    });
    await expect(
      adapter.enviarAlta({ externalId: local.external_id } as any),
    ).rejects.toMatchObject({ clase: 'definitivo' });
    await expect(
      adapter.registrarCobro(local.external_id, {} as any),
    ).rejects.toMatchObject({ clase: 'definitivo' });
    expect(client.crearPedido).not.toHaveBeenCalled();
    expect(client.registrarCobro).not.toHaveBeenCalled();
  });
});
