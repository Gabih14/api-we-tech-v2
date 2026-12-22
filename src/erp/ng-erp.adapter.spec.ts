import { NgErpAdapter } from './ng-erp.adapter';

const delegaciones = [
  ['leerCatalogo', 'items', 'getCatalogo'],
  ['listarItems', 'items', 'findAll'],
  ['leerItem', 'items', 'findOne'],
  ['getAtributos', 'items', 'getAtributos'],
  ['getFacetasAtributos', 'items', 'getFacetasAtributos'],
  ['getItemsEnviosAClientes', 'items', 'getItemsEnviosAClientes'],
  ['getCostoEnvio', 'items', 'getCostoEnvio'],
  ['crearPedido', 'stock', 'reservarStockLote'],
  ['liberar', 'stock', 'liberarStockLote'],
  ['confirmarStockLote', 'stock', 'confirmarStockLote'],
  ['restaurarStockConfirmadoLote', 'stock', 'restaurarStockConfirmadoLote'],
  ['obtenerTrazabilidadReserva', 'stock', 'obtenerTrazabilidadReserva'],
  ['reconciliarReservasHuerfanas', 'stock', 'reconciliarReservasHuerfanas'],
  ['findComprometidosConPedidos', 'stock', 'findComprometidosConPedidos'],
  [
    'restaurarComprometidosSinPedido',
    'stock',
    'restaurarComprometidosSinPedido',
  ],
  ['leerExistencias', 'stock', 'findAll'],
  ['leerExistencia', 'stock', 'findOne'],
  ['crearComprobante', 'comprobantes', 'crearDesdePedido'],
  ['cancelar', 'comprobantes', 'eliminarComprobantePorPedido'],
  ['registrarCobro', 'cobros', 'cobrarFactura'],
  ['tieneCobroFactura', 'cobros', 'tieneCobroFactura'],
  ['tieneCobroFacturaDelPedido', 'cobros', 'tieneCobroFacturaDelPedido'],
  [
    'comprobanteEliminadoDelPedido',
    'cobros',
    'comprobanteEliminadoDelPedido',
  ],
  ['resolverContactoCheckout', 'clientes', 'resolverContactoCheckout'],
  ['actualizarContactoCheckout', 'clientes', 'actualizarContactoCheckout'],
  ['ocultarContactoCheckout', 'clientes', 'ocultarContactoCheckout'],
  ['saveDireccionLink', 'clientes', 'saveDireccionLink'],
] as const;

describe('NgErpAdapter delegacion', () => {
  it.each(delegaciones)(
    '%s conserva argumentos, resultado y errores de %s.%s',
    async (name, service, target) => {
      const result = { resultado: 'sin transformar' };
      const method = jest.fn().mockResolvedValue(result);
      const services = {
        items: {},
        stock: {},
        comprobantes: {},
        cobros: {},
        clientes: {},
      };
      services[service][target] = method;
      const adapter = new NgErpAdapter(
        services.items as any,
        services.stock as any,
        services.comprobantes as any,
        services.cobros as any,
        services.clientes as any,
        {} as any,
        {} as any,
      );
      const fetchSpy = jest
        .spyOn(global, 'fetch')
        .mockRejectedValue(new Error('HTTP no permitido'));
      try {
        const args = [{ input: 1 }, undefined, false];
        expect(await (adapter[name] as Function)(...args)).toBe(result);
        expect(method).toHaveBeenCalledTimes(1);
        expect(method).toHaveBeenCalledWith(...args);
        const error = new Error('error original');
        method.mockRejectedValueOnce(error);
        await expect((adapter[name] as Function)(...args)).rejects.toBe(error);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    },
  );

  it('lee el item de checkout con las relaciones originales y conserva null', async () => {
    const repo = { findOne: jest.fn().mockResolvedValue(null) };
    const adapter = new NgErpAdapter(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      repo as any,
      {} as any,
    );
    expect(await adapter.leerItemCheckout('SKU')).toBeNull();
    expect(repo.findOne).toHaveBeenCalledWith({
      where: { id: 'SKU' },
      relations: ['stkPrecios', 'stkPrecios.moneda'],
    });
  });

  it('conserva la identidad propia sobre la del padre sin calcular descuentos', async () => {
    const qb: any = {};
    for (const method of [
      'innerJoin',
      'select',
      'addSelect',
      'where',
      'andWhere',
    ]) {
      qb[method] = jest.fn(() => qb);
    }
    qb.getRawMany = jest.fn().mockResolvedValue([
      { arbol: 'PADRE', clase: 'Marca', valor: 'heredada' },
      { arbol: 'SKU', clase: 'Marca', valor: 'propia' },
      { arbol: 'PADRE', clase: 'Material', valor: 'PLA' },
    ]);
    const adapter = new NgErpAdapter(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { createQueryBuilder: () => qb } as any,
    );
    expect(
      await adapter.leerIdentidadFilamento({
        id: 'SKU',
        idPadre: 'PADRE',
        grupo: 'FILAMENTO',
      } as any),
    ).toEqual({ category: 'FILAMENTO', marca: 'propia', material: 'PLA' });
    expect(qb.where).toHaveBeenCalledWith('n.arbol IN (:...arboles)', {
      arboles: ['SKU', 'PADRE'],
    });
  });

  it('proyecta precios de checkout sin convertir importes ni exponer relaciones ERP', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({
        id: 'SKU',
        idPadre: null,
        grupo: 'FILAMENTO',
        descripcion: 'Filamento',
        stkPrecios: [{
          lista: 'MINORISTA',
          precioVta: '19.5500',
          moneda: { id: 'DOL', cotizacion: '1032.5000', stkPrecios: [] },
        }],
      }),
    };
    const adapter = new NgErpAdapter(
      {} as any, {} as any, {} as any, {} as any, {} as any, repo as any, {} as any,
    );

    expect(await adapter.leerItemCheckout('SKU')).toEqual({
      id: 'SKU',
      idPadre: null,
      grupo: 'FILAMENTO',
      descripcion: 'Filamento',
      precios: [{
        lista: 'MINORISTA',
        precioVta: '19.5500',
        moneda: { id: 'DOL', cotizacion: '1032.5000' },
      }],
    });
  });
});
