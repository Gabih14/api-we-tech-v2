import {
  clasificarRespuestaD2Wg,
  decimalExactoD2Wg,
  mapearComprobanteVigenteD2Wg,
  mapearPedidoD2Wg,
  solicitudCancelarD2Wg,
  solicitudLiberarD2Wg,
} from './wg-d2.mapper';
import type { ContextoPedidoD2Wg, PedidoD2Wg } from './wg-d2-contracts';

// MOCK_LOCAL: formas mínimas construidas desde documentación, no fixtures WG reales.
const contexto: ContextoPedidoD2Wg = {
  externalId: 'test-d2-1',
  erpCaminoLocal: 'WG',
};
const documento = {
  tipo: 'FX',
  comprobante: 'X 00001 00000001',
  numero: '00000001',
  total: '100.00',
  cae: '00000000000001',
};
const respuesta = (cambios: Record<string, unknown> = {}) => ({
  pedido: { id: 7, origen: 'tienda', externalId: contexto.externalId },
  estado: 'facturado',
  factura: { ...documento },
  saldo: '100.00',
  ...cambios,
});
function dato(raw = respuesta(), ctx = contexto): PedidoD2Wg {
  const result = mapearPedidoD2Wg(raw, ctx);
  if (result.tipo === 'INVALIDO') throw Error('Fixture inválido');
  return result.dato;
}

describe('D2.1 contratos puros: importes e identidades sin pérdida', () => {
  it.each([
    '0',
    '-0.00',
    '000100.0100',
    '900719925474099312345.123456789',
    '-1.23',
    '0.00000000000000001',
  ])('conserva exactamente %s', (value) =>
    expect(decimalExactoD2Wg(value)).toBe(value),
  );
  it.each([0, 17, Number.MAX_SAFE_INTEGER])(
    'admite entero numérico exacto %s',
    (value) => {
      expect(decimalExactoD2Wg(value)).toBe(String(value));
    },
  );
  it.each([
    -0,
    0.1,
    100.01,
    Number.MAX_SAFE_INTEGER + 1,
    NaN,
    Infinity,
    null,
    true,
    {},
    '1e3',
    ' 1.00',
    '1,00',
    '',
    '+1',
  ])('rechaza valor no exacto/formato no confirmado %j', (value) => {
    expect(decimalExactoD2Wg(value)).toBeUndefined();
  });
  it('no expone cliente, secretos ni campos ajenos al contrato', () => {
    const result = dato(
      respuesta({
        cliente: { email: 'private-test' },
        token: 'secret-test',
        factura: { ...documento, token: 'document-secret' },
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(
      /private-test|secret-test|document-secret/,
    );
    expect(result.factura).toMatchObject({
      estado: 'VALIDO',
      valor: {
        numero: { valor: '00000001' },
        cae: { valor: '00000000000001' },
      },
    });
  });
  it('no intenta recuperar un identificador numérico ya redondeado', () => {
    const result = mapearPedidoD2Wg(
      respuesta({
        factura: { ...documento, numero: Number.MAX_SAFE_INTEGER + 1 },
      }),
      contexto,
    );
    expect(result.tipo).toBe('REVISION');
    expect(
      dato(
        respuesta({
          factura: { ...documento, numero: Number.MAX_SAFE_INTEGER + 1 },
        }),
      ).factura,
    ).toMatchObject({ valor: { numero: { estado: 'INVALIDO' } } });
  });
});

describe('D2.1 lectura y revisión de contratos', () => {
  it.each([
    null,
    [],
    {},
    { pedido: null },
    respuesta({
      pedido: { id: 1, origen: 'otro', externalId: contexto.externalId },
    }),
    respuesta({ pedido: { id: 1, origen: 'tienda', externalId: 'test-otro' } }),
  ])('no atribuye respuesta sin identidad %j', (raw) => {
    expect(mapearPedidoD2Wg(raw, contexto).tipo).toBe('INVALIDO');
  });
  it.each(['recibido', 'reservado', 'facturado', 'entregado', 'cancelado'])(
    'reconoce el estado documentado %s',
    (estado) => {
      expect(dato(respuesta({ estado })).estado).toEqual({
        estado: 'VALIDO',
        valor: estado,
      });
    },
  );
  it.each(['preparado', '', null, false, undefined])(
    'no inventa significado para estado %j',
    (estado) => {
      expect(mapearPedidoD2Wg(respuesta({ estado }), contexto).tipo).toBe(
        'REVISION',
      );
    },
  );
  it('distingue ausente, null, inválido y válido', () => {
    expect(dato().reserva.vencida).toEqual({ estado: 'AUSENTE' });
    expect(dato(respuesta({ reservaVencida: null })).reserva.vencida).toEqual({
      estado: 'NULO',
    });
    expect(
      dato(respuesta({ reservaVencida: 'false' })).reserva.vencida,
    ).toEqual({ estado: 'INVALIDO' });
    expect(dato(respuesta({ reservaVencida: false })).reserva.vencida).toEqual({
      estado: 'VALIDO',
      valor: false,
    });
  });
  it('preserva la fecha de reserva sin asumir zona horaria ni vencerla localmente', () => {
    const result = dato(
      respuesta({
        estado: 'reservado',
        factura: null,
        reservaVence: '2026-12-10 12:00:00',
        reservaMinutos: 20,
        pagoAVerificar: true,
      }),
    );
    expect(result.reserva).toMatchObject({
      vence: { valor: '2026-12-10 12:00:00' },
      minutos: { valor: 20 },
      pagoAVerificar: { valor: true },
      vencida: { estado: 'AUSENTE' },
    });
  });
  it.each([0, -1, 1.5, '20'])(
    'reservaMinutos inválido %j',
    (reservaMinutos) => {
      expect(
        mapearPedidoD2Wg(respuesta({ reservaMinutos }), contexto).tipo,
      ).toBe('REVISION');
    },
  );
  it.each([
    ['100.00', 'PENDIENTE'],
    ['25.000', 'PARCIAL'],
    ['0.00', 'SIN_SALDO'],
    ['-0.01', 'SALDO_A_FAVOR'],
    ['100.01', 'INCONSISTENTE'],
  ])('describe saldo %s como %s, sin acreditar un cobro', (saldo, esperado) => {
    const result = dato(respuesta({ saldo }));
    expect(result.situacionSaldo).toBe(esperado);
    expect(result.cobro.estado).toBe('AUSENTE');
    expect(result.moneda).toBe('NO_CONFIRMADA_POR_ESTE_CONTRATO');
    expect(result.mutaciones).toBe('NO_AUTORIZADAS_POR_ESTE_CONTRATO');
  });
  it('compara importes muy grandes y fracciones sin Number ni redondeo', () => {
    expect(
      dato(
        respuesta({
          factura: {
            ...documento,
            total: '900719925474099312345.00000000000000002',
          },
          saldo: '900719925474099312345.00000000000000001',
        }),
      ).situacionSaldo,
    ).toBe('PARCIAL');
    expect(
      dato(respuesta({ saldo: '0.00000000000000001' })).situacionSaldo,
    ).toBe('PARCIAL');
  });
  it.each([{}, null, 1])(
    'factura no utilizable %j requiere revisión',
    (factura) => {
      expect(mapearPedidoD2Wg(respuesta({ factura }), contexto).tipo).toBe(
        'REVISION',
      );
    },
  );
  it('saldo cero y cobro observado no prueban aplicación de una operación propia', () => {
    const result = dato(
      respuesta({ saldo: '0.00', cobro: { numero: '000009' } }),
    );
    expect(result.cobro).toMatchObject({
      valor: { numero: { valor: '000009' } },
    });
    expect(result).not.toHaveProperty('operacionAplicada');
    expect(result).not.toHaveProperty('confirmarPedido');
  });
  it('preserva NC y reemplazo sin inferir un reintegro', () => {
    const result = dato(
      respuesta({
        estado: 'cancelado',
        saldo: '0.00',
        notaCredito: { ...documento, tipo: 'NC' },
        reemplazaA: { ...documento },
        aDevolver: '100.00',
      }),
    );
    expect(result.notaCredito).toMatchObject({
      estado: 'VALIDO',
      valor: { tipo: { valor: 'NC' } },
    });
    expect(result.reemplazaA).toMatchObject({ estado: 'VALIDO' });
    expect(result.devolucion).toEqual({
      aDevolver: {
        estado: 'NO_CONFIRMADO',
        forma: 'string',
        decimalObservado: '100.00',
      },
      dineroDevuelto: 'NO_ACREDITADO_POR_ESTE_CONTRATO',
    });
    expect(
      mapearPedidoD2Wg(respuesta({ aDevolver: '100.00' }), contexto).tipo,
    ).toBe('REVISION');
  });
  it('NC sin aDevolver tampoco acredita devolución ni ausencia de deuda', () => {
    const result = dato(
      respuesta({ notaCredito: { ...documento, tipo: 'NC' } }),
    );
    expect(result.devolucion.aDevolver.estado).toBe('AUSENTE');
    expect(result.devolucion.dineroDevuelto).toBe(
      'NO_ACREDITADO_POR_ESTE_CONTRATO',
    );
  });
  it('conserva presencia de esquema desconocido sin copiar datos privados', () => {
    const result = dato(
      respuesta({
        aDevolver: { dato: 'private-test' },
        plataARevisar: [{ detalle: 'private-test' }],
      }),
    );
    expect(result.devolucion.aDevolver).toEqual({
      estado: 'NO_CONFIRMADO',
      forma: 'object',
    });
    expect(result.plataARevisar).toEqual({
      estado: 'VALIDO',
      valor: { cantidad: 1 },
    });
    expect(JSON.stringify(result)).not.toContain('private-test');
  });
  it('exige revisión ante error remoto aun con estado conocido', () => {
    expect(
      mapearPedidoD2Wg(respuesta({ error: 'private-error' }), contexto).tipo,
    ).toBe('REVISION');
  });
});

describe('D2.1 documento vigente e históricos', () => {
  it('separa original y vigente y conserva el aviso de número reutilizado', () => {
    const result = mapearComprobanteVigenteD2Wg(
      {
        original: documento,
        vigente: { ...documento, tipo: 'FB', comprobante: 'B 00001 00000002' },
        numeroReusado: true,
        pases: [{ clase: 'PASE_NG' }],
      },
      contexto.externalId,
    );
    expect(result.tipo).toBe('REVISION'); // Esquema de los elementos de pases pendiente.
    if (result.tipo === 'INVALIDO') throw Error();
    expect(result.dato.vigente).toMatchObject({
      valor: {
        tipo: { valor: 'FB' },
        comprobante: { valor: 'B 00001 00000002' },
      },
    });
    expect(result.dato.original).toMatchObject({
      valor: { tipo: { valor: 'FX' } },
    });
    expect(result.dato.numeroReusado).toEqual({
      estado: 'VALIDO',
      valor: true,
    });
    expect(result.dato.externalIdConsultado).toBe(contexto.externalId);
  });
  it.each([null, [], {}])(
    'no confirma factura vigente sin documento %j',
    (raw) => {
      expect(
        mapearComprobanteVigenteD2Wg(raw, contexto.externalId).tipo,
      ).not.toBe('VALIDO');
    },
  );
  it.each([
    [contexto, true],
    [{ ...contexto, erpCaminoLocal: 'NG' as const }, undefined],
    [{ ...contexto, erpCaminoLocal: 'NG' as const }, false],
  ])(
    'impide operar históricos aunque el remoto omita/niegue la marca: %j %j',
    (ctx, caminoViejo) => {
      const pedido = dato(respuesta({ caminoViejo }), ctx);
      expect(pedido.ambito).toBe('HISTORICO_NG');
      expect(pedido.mutaciones).toBe('PROHIBIDAS_HISTORICO');
      expect(() => solicitudLiberarD2Wg(ctx, pedido)).toThrow();
      expect(() =>
        solicitudCancelarD2Wg(ctx, pedido, 'test cancelacion'),
      ).toThrow();
    },
  );
  it('acepta histórico sin id numérico sin promoverlo a WG', () => {
    const raw = respuesta({
      caminoViejo: true,
      pedido: { origen: 'tienda', externalId: contexto.externalId },
    });
    expect(dato(raw).id.estado).toBe('AUSENTE');
    expect(dato(raw).ambito).toBe('HISTORICO_NG');
  });
});

describe('D2.1 DTO internos y clasificación sin despacho', () => {
  it('liberar no inventa cuerpo HTTP ni clave remota de idempotencia', () => {
    const result = solicitudLiberarD2Wg(contexto, dato());
    expect(result).toEqual({
      operacion: 'LIBERAR',
      externalId: contexto.externalId,
      contratoCuerpo: 'PENDIENTE_CONFIRMACION',
    });
    expect(result).not.toHaveProperty('cuerpo');
  });
  it('cancelar conserva exactamente el motivo y admite 300 caracteres Unicode', () => {
    const motivo = '🙂'.repeat(300);
    expect(solicitudCancelarD2Wg(contexto, dato(), motivo).cuerpo).toEqual({
      motivo,
    });
    expect(
      solicitudCancelarD2Wg(contexto, dato(), '  test  ').cuerpo.motivo,
    ).toBe('  test  ');
  });
  it.each(['', 'ab', '   ', 'x'.repeat(301), null, {}, 123])(
    'rechaza motivo inválido %j',
    (motivo) => {
      expect(() => solicitudCancelarD2Wg(contexto, dato(), motivo)).toThrow();
    },
  );
  it('rechaza contexto inválido, identidad cruzada e id ausente', () => {
    expect(() =>
      solicitudLiberarD2Wg({ ...contexto, externalId: '../x' }, dato()),
    ).toThrow();
    expect(() =>
      solicitudLiberarD2Wg({ ...contexto, externalId: 'test-other' }, dato()),
    ).toThrow();
    expect(() =>
      solicitudLiberarD2Wg(
        contexto,
        dato(
          respuesta({
            pedido: { origen: 'tienda', externalId: contexto.externalId },
          }),
        ),
      ),
    ).toThrow();
  });
  it.each([
    [undefined, {}, 'AMBIGUO'],
    [200, {}, 'AMBIGUO'],
    [202, {}, 'AMBIGUO'],
    [302, {}, 'AMBIGUO'],
    [500, {}, 'AMBIGUO'],
    [502, {}, 'AMBIGUO'],
    [401, {}, 'BLOQUEADO'],
    [403, {}, 'BLOQUEADO'],
    [423, {}, 'REINTENTABLE'],
    [503, {}, 'BLOQUEADO'],
    [503, { ocupado: true }, 'REINTENTABLE'],
    [503, { sinBase: true }, 'REINTENTABLE'],
    [429, {}, 'REINTENTABLE'],
    [409, {}, 'RECHAZO'],
    [409, { bloqueo: true }, 'REINTENTABLE'],
    [422, {}, 'RECHAZO'],
    [404, {}, 'RECHAZO'],
    [404, { detalle: { sinPedidos: true } }, 'BLOQUEADO'],
    [404, { detalle: { caminoViejo: true } }, 'RECHAZO'],
    [404, { detalle: { pagoGuardado: true } }, 'REVISION'],
    [
      422,
      { detalle: { pagadoSinStock: true, pagoGuardado: true } },
      'REVISION',
    ],
  ] as const)(
    'clasifica cancelación HTTP %j con %j como %s sin permitir reenvío',
    (status, cuerpo, esperado) => {
      expect(
        clasificarRespuestaD2Wg('CANCELAR', { status, cuerpo }, contexto),
      ).toMatchObject({ tipo: esperado, reenvioAutomatico: false });
    },
  );
  it.each(['LIBERAR', 'CANCELAR'] as const)(
    'HTTP 200 cancelado no prueba efecto único de %s',
    (operacion) => {
      expect(
        clasificarRespuestaD2Wg(
          operacion,
          { status: 200, cuerpo: respuesta({ estado: 'cancelado' }) },
          contexto,
        ),
      ).toMatchObject({
        tipo: 'REVISION',
        motivo: 'efecto_de_mutacion_pendiente_de_contrato',
      });
    },
  );
  it('consulta exitosa no otorga permiso de mutar ni confirma pagos', () => {
    expect(
      clasificarRespuestaD2Wg(
        'CONSULTAR',
        { status: 200, cuerpo: respuesta() },
        contexto,
      ),
    ).toMatchObject({
      tipo: 'EXITO',
      reenvioAutomatico: false,
      pedido: { mutaciones: 'NO_AUTORIZADAS_POR_ESTE_CONTRATO' },
    });
  });
  it('JSON inválido en lectura no se interpreta como pedido inexistente', () => {
    expect(
      clasificarRespuestaD2Wg(
        'CONSULTAR',
        { status: 200, cuerpo: {} },
        contexto,
      ),
    ).toMatchObject({ tipo: 'REVISION', motivo: 'respuesta_sin_identidad' });
  });
  it('no oculta la marca histórica detrás de pagoGuardado', () => {
    expect(
      clasificarRespuestaD2Wg(
        'CANCELAR',
        {
          status: 404,
          cuerpo: { detalle: { caminoViejo: true, pagoGuardado: true } },
        },
        contexto,
      ),
    ).toMatchObject({
      tipo: 'RECHAZO',
      motivo: 'historico_solo_lectura',
      senales: ['CAMINO_VIEJO', 'PAGO_GUARDADO'],
    });
  });
});
