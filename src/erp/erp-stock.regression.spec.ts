import { NgErpAdapter } from './ng-erp.adapter';
import { StkExistenciaService } from '../stk-existencia/stk-existencia.service';
import { StockReserva } from '../stk-existencia/entities/stock-reserva.entity';
import { StockReservaItem } from '../stk-existencia/entities/stock-reserva-item.entity';

describe('Conciliacion NG a traves del adaptador', () => {
  it.each([
    ['transfer', 'APROBADO', 'conservar'],
    ['transfer', 'APROBADO_MANUAL', 'conservar'],
    ['transfer', 'PENDIENTE', 'conservar'],
    ['transfer', 'ERROR_STOCK', 'conservar'],
    ['transfer', 'REQUIERE_ATENCION', 'conservar'],
    ['online', 'APROBADO', 'confirmar'],
    ['online', 'APROBADO_MANUAL', 'confirmar'],
    ['online', 'PENDIENTE', 'conservar'],
    ['online', 'CANCELADO', 'liberar'],
    ['transfer', 'CANCELADO', 'liberar'],
    ['transfer', 'CANCELADO_MANUAL', 'liberar'],
  ])(
    '%s %s: %s sin cambiar la regla existente',
    async (metodo_pago, estado, accion) => {
      const reservas = {
        find: jest
          .fn()
          .mockResolvedValue([{ id: 'reserva', externalId: 'pedido' }]),
      };
      const items = {
        find: jest
          .fn()
          .mockResolvedValue([
            { item: 'SKU', cantidad: '3', deposito: 'LOCAL' },
          ]),
      };
      const existenciaRepo = {
        manager: {
          getRepository: (entity) => {
            if (entity === StockReserva) return reservas;
            if (entity === StockReservaItem) return items;
            throw new Error('Repositorio no esperado');
          },
        },
      };
      const pedidoItemRepo = {
        manager: {
          getRepository: () => ({
            findOne: jest.fn().mockResolvedValue({ metodo_pago, estado }),
          }),
        },
      };
      const stock = new StkExistenciaService(
        existenciaRepo as any,
        pedidoItemRepo as any,
      );
      const confirmar = jest
        .spyOn(stock, 'confirmarStockLote')
        .mockResolvedValue([]);
      const liberar = jest.spyOn(stock, 'liberarStockLote').mockResolvedValue();
      const adapter = new NgErpAdapter(
        {} as any,
        stock,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const result = await adapter.reconciliarReservasHuerfanas(30);
      expect(confirmar).toHaveBeenCalledTimes(accion === 'confirmar' ? 1 : 0);
      expect(liberar).toHaveBeenCalledTimes(accion === 'liberar' ? 1 : 0);
      expect(result.confirmadas).toHaveLength(accion === 'confirmar' ? 1 : 0);
      expect(result.liberadas).toHaveLength(accion === 'liberar' ? 1 : 0);
      if (accion === 'conservar') expect(items.find).not.toHaveBeenCalled();
    },
  );
});
