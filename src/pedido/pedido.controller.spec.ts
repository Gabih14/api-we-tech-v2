jest.mock('uuid', () => ({ v4: () => 'pedido-test' }));

import { PedidoController } from './pedido.controller';
import type { CreatePedidoDto } from './dto/create-pedido.dto';
import type { PedidoService } from './pedido.service';

describe('Respuestas de pedidos en E1-2A', () => {
  const visible = { external_id: 'pedido-ng', estado: 'PENDIENTE' };
  const pedido = { ...visible, erp_camino: 'NG' };
  const servicio = {
    crear: jest.fn(async () => ({ pedido, naveUrl: 'https://nave.test' })),
    encontrarPropio: jest.fn(async () => pedido),
    listarParaDashboard: jest.fn(async () => ({
      items: [pedido], total: 1, page: 1, limit: 20,
    })),
    aprobarManual: jest.fn(async () => ({ pedido, yaAprobado: false })),
  };
  const controller = new PedidoController(servicio as unknown as PedidoService);

  it('mantiene la forma de checkout, detalle, dashboard y respuesta administrativa', async () => {
    await expect(controller.crear({} as CreatePedidoDto, { tienda: { propietario: "a".repeat(64) } } as any)).resolves.toEqual({
      pedido: visible,
      naveUrl: 'https://nave.test',
    });
    await expect(controller.getByExternalId(pedido.external_id, { tienda: { propietario: "a".repeat(64) } } as any)).resolves.toEqual(visible);
    await expect(controller.listarDashboard({})).resolves.toEqual({
      items: [visible], total: 1, page: 1, limit: 20,
    });
    await expect(controller.aprobarManual(pedido.external_id)).resolves.toEqual({
      message: 'Pedido aprobado manualmente',
      pedido: visible,
      yaAprobado: false,
    });
    expect(pedido.erp_camino).toBe('NG');
  });
});
