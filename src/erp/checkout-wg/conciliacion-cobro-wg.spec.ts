import { evaluarConciliacionCobroWg } from './conciliacion-cobro-wg';

const EXT = 'test-' + 'a'.repeat(32);
const local = {
  externalId: EXT,
  operacion: 'test-op-1',
  importeCentavos: '10001',
  medio: 'NAVE' as const,
};
const remoto = () => ({
  pedido: { id: 7, origen: 'tienda', externalId: EXT },
  estado: 'facturado',
  factura: { tipo: 'FX', comprobante: 'X 00001 00000001', total: '100.01' },
  saldo: '0.00',
  cobro: { numero: 'COBRO-FICTICIO' },
});
describe('Conciliacion WG: observaciones, nunca atribucion inventada', () => {
  it('saldo parcial no atribuye a nuestro pago un cobro hecho en el local', () => {
    const result = evaluarConciliacionCobroWg(local, {
      status: 200,
      cuerpo: {
        ...remoto(),
        saldo: '50.00',
        cobro: { numero: 'COBRO-LOCAL-FICTICIO' },
      },
    });
    expect(result.pedido?.situacionSaldo).toBe('PARCIAL');
    expect(result.aplicadoConfirmado).toBe(false);
    expect(result.autorizaReenvio).toBe(false);
  });
  it('ni factura coincidente ni saldo cero ni cobro.numero prueban nuestra operacion', () => {
    expect(
      evaluarConciliacionCobroWg(local, { status: 200, cuerpo: remoto() }),
    ).toMatchObject({
      tipo: 'OBSERVADO_SIN_ATRIBUCION',
      totalFacturaCoincide: true,
      aplicadoConfirmado: false,
      autorizaReenvio: false,
      operacionLocal: local.operacion,
    });
  });
  it('confirma solo el cobro atribuible por operacion, numero, importe, medio y pedido', () => {
    expect(
      evaluarConciliacionCobroWg(local, {
        status: 200,
        cuerpo: {
          ...remoto(),
          cobros: [
            {
              numero: 'COBRO-WG-1',
              operacion: local.operacion,
              importe: '100.01',
              medio: 'NAVE',
            },
          ],
        },
      }),
    ).toMatchObject({
      tipo: 'APLICADO_CONFIRMADO',
      aplicadoConfirmado: true,
      autorizaReenvio: false,
    });
  });
  it.each([
    [
      { numero: '1', operacion: 'otra', importe: '100.01', medio: 'NAVE' },
      'OBSERVADO_SIN_ATRIBUCION',
    ],
    [
      {
        numero: '1',
        operacion: local.operacion,
        importe: '100.02',
        medio: 'NAVE',
      },
      'REVISION',
    ],
    [
      {
        numero: '1',
        operacion: local.operacion,
        importe: '100.01',
        medio: 'TRANSFERENCIA',
      },
      'REVISION',
    ],
  ])('no atribuye un cobro remoto discordante %j', (cobro, tipo) => {
    expect(
      evaluarConciliacionCobroWg(local, {
        status: 200,
        cuerpo: { ...remoto(), cobros: [cobro] },
      }),
    ).toMatchObject({ tipo, aplicadoConfirmado: false });
  });
  it('ignora un supuesto eco de operacion no documentado', () => {
    const result = evaluarConciliacionCobroWg(local, {
      status: 200,
      cuerpo: {
        ...remoto(),
        operacion: local.operacion,
        importe: '100.01',
        moneda: 'ARS',
      },
    });
    expect(result.aplicadoConfirmado).toBe(false);
  });
  it.each(['100.02', '100.001', '900719925474099312345678901234.56'])(
    'compara exactamente o deja sin comparar total %s',
    (total) => {
      const body = remoto();
      body.factura.total = total;
      const result = evaluarConciliacionCobroWg(local, {
        status: 200,
        cuerpo: body,
      });
      expect(result.totalFacturaCoincide).toBe(
        total === '100.001' ? undefined : false,
      );
      expect(result.aplicadoConfirmado).toBe(false);
    },
  );
  it('conserva exactitud mas alla de Number.MAX_SAFE_INTEGER', () => {
    const body = remoto();
    body.factura.total = '900719925474099312345678901234.56';
    const result = evaluarConciliacionCobroWg(
      { ...local, importeCentavos: '90071992547409931234567890123456' },
      { status: 200, cuerpo: body },
    );
    expect(result.totalFacturaCoincide).toBe(true);
  });
  it.each([undefined, 408, 423, 429, 500, 502, 503, 504])(
    'consulta %s queda pendiente',
    (status) => {
      expect(evaluarConciliacionCobroWg(local, { status })).toMatchObject({
        tipo: 'PENDIENTE',
        aplicadoConfirmado: false,
        autorizaReenvio: false,
      });
    },
  );
  it.each([
    {
      status: 422,
      cuerpo: { detalle: { pagoGuardado: true } },
      tipo: 'REVISION',
    },
    {
      status: 404,
      cuerpo: { detalle: { pagoGuardado: true, caminoViejo: true } },
      tipo: 'REVISION',
    },
    {
      status: 404,
      cuerpo: { detalle: { pagoGuardado: true } },
      tipo: 'PENDIENTE',
    },
    {
      status: 422,
      cuerpo: { detalle: { pagadoSinStock: true } },
      tipo: 'REVISION',
    },
    { status: 404, cuerpo: {}, tipo: 'REVISION' },
    {
      status: 200,
      cuerpo: { ...remoto(), caminoViejo: true },
      tipo: 'REVISION',
    },
    {
      status: 200,
      cuerpo: {
        ...remoto(),
        pedido: { origen: 'tienda', externalId: 'otro', id: 1 },
      },
      tipo: 'REVISION',
    },
  ])('clasifica sin autorizar reenvio: %j', ({ status, cuerpo, tipo }) => {
    expect(evaluarConciliacionCobroWg(local, { status, cuerpo })).toMatchObject(
      {
        tipo,
        aplicadoConfirmado: false,
        autorizaReenvio: false,
      },
    );
  });
  it('mantiene nota de credito separada de dinero devuelto y sin atribuir reemplazos', () => {
    const result = evaluarConciliacionCobroWg(local, {
      status: 200,
      cuerpo: {
        ...remoto(),
        notaCredito: {
          tipo: 'NC',
          comprobante: 'NC FICTICIA',
          total: '100.01',
        },
        reemplazaA: { tipo: 'FX', comprobante: 'X ANTERIOR', total: '100.01' },
        aDevolver: '100.01',
      },
    });
    expect(result.pedido?.devolucion.dineroDevuelto).toBe(
      'NO_ACREDITADO_POR_ESTE_CONTRATO',
    );
    expect(result.aplicadoConfirmado).toBe(false);
  });
});
