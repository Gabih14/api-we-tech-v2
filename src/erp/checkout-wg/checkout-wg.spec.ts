import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import {
  cotizarCheckoutWg,
  instanteReservaWg,
  normalizarSolicitudCheckoutWg,
} from './checkout-wg.quote';
import type {
  SnapshotPreciosCheckoutWg,
  SolicitudIntentoCheckoutWg,
} from './checkout-wg.types';

const NOW = Date.parse('2026-12-12T15:00:00Z');
const KEY = 'intento-local-0001',
  OWNER = 'identidad-confiable-de-prueba';
const preparado = (referencia: string) => ({
  tipo: 'PREPARADO' as const,
  referencia,
  transaccionId: `tx-${referencia}`,
  checkoutUrl: `https://checkout.sandbox.invalid/${referencia}`,
  importeCentavos: '2002',
  moneda: 'ARS' as const,
});
const request = (): SolicitudIntentoCheckoutWg => ({
  medio: 'online',
  productos: [{ sku: 'SKU', cantidad: 2 }],
});
const item = (price = '10.01', extra: Record<string, unknown> = {}) => ({
  id: 'SKU',
  descripcion: 'Producto ficticio á ñ',
  padre: null,
  esPadre: false,
  visible: true,
  discontinuado: false,
  disponibleWeb: '20.000000',
  precios: { MINORISTA: { precio: price, moneda: 'PES' } },
  ...extra,
});
const snapshot = (price = '10.01'): SnapshotPreciosCheckoutWg => ({
  items: [item(price)],
  moneda: 'PES',
  observadoEnMs: NOW - 1,
  vigenteHastaMs: NOW + 20000,
});

/** Mock transaccional serializado con rollback: no abre sockets ni carga .env. */
function memory() {
  let rows = new Map<string, CheckoutWgIntento>(),
    queue = Promise.resolve();
  let now = NOW,
    failSave = false,
    duplicateOnce = false;
  const locks: any[] = [],
    touched: any[] = [];
  const back = {
    transaction: jest.fn(async (work: any) => {
      const previous = queue;
      let release!: () => void;
      queue = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      const copy = structuredClone(rows);
      const find = (where: any) =>
        [...copy.values()].find((row) =>
          Object.entries(where).every(([k, v]) => row[k] === v),
        ) ?? null;
      const manager = {
        query: jest.fn(async (sql: string) => {
          expect(sql).toContain('CURRENT_TIMESTAMP(3)');
          return [{ ahora: String(now) }];
        }),
        findOneBy: jest.fn(async (type: any, where: any) => {
          touched.push(type);
          return structuredClone(find(where));
        }),
        findOne: jest.fn(async (type: any, opts: any) => {
          touched.push(type);
          locks.push(opts.lock);
          return structuredClone(find(opts.where));
        }),
        findOneOrFail: jest.fn(async (type: any, opts: any) => {
          touched.push(type);
          locks.push(opts.lock);
          const row = find(opts.where);
          if (!row) throw Error('Missing');
          return structuredClone(row);
        }),
        create: jest.fn((type: any, data: any) => {
          touched.push(type);
          return Object.assign(new type(), structuredClone(data));
        }),
        save: jest.fn(async (type: any, data: CheckoutWgIntento) => {
          touched.push(type);
          if (failSave) {
            failSave = false;
            throw Error('Fallo back ficticio');
          }
          if (duplicateOnce) {
            duplicateOnce = false;
            throw Object.assign(Error('Duplicado ficticio'), {
              code: 'ER_DUP_ENTRY',
            });
          }
          if (
            [...copy.values()].some(
              (r) =>
                r.id !== data.id &&
                (r.clave_hash === data.clave_hash ||
                  r.external_id === data.external_id),
            )
          )
            throw Object.assign(Error('Duplicado ficticio'), {
              code: 'ER_DUP_ENTRY',
            });
          copy.set(data.id, structuredClone(data));
          return structuredClone(data);
        }),
      };
      try {
        const result = await work(manager);
        rows = copy;
        return result;
      } finally {
        release();
      }
    }),
  };
  return {
    service: new CheckoutWgIntentoService(back as any),
    back,
    locks,
    touched,
    count: () => rows.size,
    rows: () => structuredClone(rows),
    advance: (ms: number) => {
      now += ms;
    },
    failNext: () => {
      failSave = true;
    },
    duplicate: () => {
      duplicateOnce = true;
    },
  };
}
const reservation = (
  externalId: string,
  extra: Record<string, unknown> = {},
) => ({
  status: 200,
  cuerpo: {
    pedido: { id: 1, origen: 'tienda', externalId },
    estado: 'reservado',
    reservaVence: '2026-12-12T15:15:00Z',
    reservaMinutos: 15,
    ...extra,
  },
});
async function reserved(env = memory()) {
  const row = await env.service.crear(OWNER, KEY, request(), snapshot());
  const op = await env.service.iniciarReserva(row.id, OWNER);
  const result = await env.service.registrarReserva(
    row.id,
    OWNER,
    op.token!,
    reservation(row.externalId),
  );
  return { ...env, row: result, reservaToken: op.token! };
}

describe('cotizacion exacta WG, sin HTTP', () => {
  it('conserva cuatro decimales y redondea suma por SKU al centavo sin Number monetario', () => {
    expect(
      cotizarCheckoutWg(
        normalizarSolicitudCheckoutWg(request()),
        snapshot('10.0050'),
        NOW,
      ),
    ).toMatchObject({
      totalCentavos: '2001',
      lineas: [{ precio: '10.0050', subtotalCentavos: '2001' }],
    });
    expect(
      cotizarCheckoutWg(request(), snapshot('9007199254740993.01'), NOW)
        .totalCentavos,
    ).toBe('1801439850948198602');
  });
  it('normaliza orden/duplicados del carrito sin perder cantidades', () => {
    expect(
      normalizarSolicitudCheckoutWg({
        medio: 'transfer',
        productos: [
          { sku: 'B', cantidad: 1 },
          { sku: 'A', cantidad: 1 },
          { sku: 'A', cantidad: 2 },
        ],
      }),
    ).toEqual({
      medio: 'transfer',
      productos: [
        { sku: 'A', cantidad: 3 },
        { sku: 'B', cantidad: 1 },
      ],
    });
  });
  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rechaza cantidad %s',
    (cantidad) => {
      expect(() =>
        normalizarSolicitudCheckoutWg({
          medio: 'online',
          productos: [{ sku: 'SKU', cantidad }],
        }),
      ).toThrow(BadRequestException);
    },
  );
  it.each(['10,01', '1e2', '-1', '0', '10.00001'])(
    'rechaza precio %s',
    (price) => {
      expect(() =>
        cotizarCheckoutWg(request(), snapshot(price), NOW),
      ).toThrow();
    },
  );
  it.each([
    { visible: false },
    { esPadre: true },
    { discontinuado: true },
    { disponibleWeb: '1.999999' },
    { disponibleWeb: 1.5 },
    { precios: { MINORISTA: { precio: '10.01', moneda: 'USD' } } },
  ])('bloquea item no operable %j', (patch) => {
    const s = snapshot();
    s.items = [item('10.01', patch)];
    expect(() => cotizarCheckoutWg(request(), s, NOW)).toThrow();
  });
  it('rechaza snapshot vencido, futuro, ambiguo y duplicado', () => {
    for (const patch of [
      { vigenteHastaMs: NOW },
      { observadoEnMs: NOW + 1 },
      { vigenteHastaMs: NOW + 60000 },
      { items: [item(), item()] },
    ])
      expect(() =>
        cotizarCheckoutWg(request(), { ...snapshot(), ...patch }, NOW),
      ).toThrow();
  });
  it('no acepta ajustes/cliente/flete ignorados ni costos inventados', () => {
    expect(() =>
      normalizarSolicitudCheckoutWg({
        ...request(),
        cupon: 'NO-IMPLEMENTADO',
      } as any),
    ).toThrow();
    expect(() =>
      normalizarSolicitudCheckoutWg({
        ...request(),
        productos: [{ sku: 'SKU', cantidad: 1, precio: 1 }],
      } as any),
    ).toThrow();
  });
  it.each([
    '2026-02-30 10:00:00',
    '2026-12-12T25:00:00Z',
    '2026-12-12T10:00:00',
    '2026-12-12T10:00:00+15:00',
    'texto',
  ])('no inventa zona/fecha para %s', (value) =>
    expect(instanteReservaWg(value)).toBeUndefined(),
  );
  it('interpreta Mendoza y offsets independientemente del host', () => {
    expect(instanteReservaWg('2026-12-12 12:15:00')).toBe(
      Date.parse('2026-12-12T15:15:00Z'),
    );
    expect(instanteReservaWg('2026-12-12T12:15:00-03:00')).toBe(
      Date.parse('2026-12-12T15:15:00Z'),
    );
  });
});

describe('intento persistente WG: mock transaccional, sin bases reales', () => {
  it('replay estable incluso con otro snapshot; no recotiza ni extiende vencimiento', async () => {
    const e = memory(),
      a = await e.service.crear(OWNER, KEY, request(), snapshot());
    const b = await e.service.crear(OWNER, KEY, request(), snapshot('200'));
    expect(b).toEqual(a);
    expect(e.count()).toBe(1);
    expect(a.externalId).toMatch(/^test-/);
    const restarted = new CheckoutWgIntentoService(e.back as any);
    expect(await restarted.consultar(a.id, OWNER)).toEqual(a);
    expect(JSON.stringify(a)).not.toMatch(
      /clave_hash|token|ambito_hash|naveUrl|instrucciones/,
    );
  });
  it('no devuelve ni cambia un pedido de otro titular', async () => {
    const e = memory(),
      a = await e.service.crear(OWNER, KEY, request(), snapshot());
    await expect(
      e.service.consultar(a.id, 'otro-titular'),
    ).rejects.toBeInstanceOf(NotFoundException);
    const b = await e.service.crear('otro-titular', KEY, request(), snapshot());
    expect(b.id).not.toBe(a.id);
  });
  it('misma clave con distinto carrito o medio da conflicto y no sobrescribe', async () => {
    const e = memory(),
      a = await e.service.crear(OWNER, KEY, request(), snapshot());
    for (const changed of [
      { ...request(), medio: 'transfer' as const },
      { ...request(), productos: [{ sku: 'SKU', cantidad: 1 }] },
    ])
      await expect(
        e.service.crear(OWNER, KEY, changed, snapshot()),
      ).rejects.toBeInstanceOf(ConflictException);
    expect(await e.service.consultar(a.id, OWNER)).toEqual(a);
  });
  it('concurrencia de varios servicios deja un intento y una sola adquisicion', async () => {
    const e = memory(),
      other = new CheckoutWgIntentoService(e.back as any);
    const rows = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 ? other : e.service).crear(OWNER, KEY, request(), snapshot()),
      ),
    );
    expect(new Set(rows.map((r) => r.id)).size).toBe(1);
    expect(e.count()).toBe(1);
    const ops = await Promise.all([
      e.service.iniciarReserva(rows[0].id, OWNER),
      other.iniciarReserva(rows[0].id, OWNER),
    ]);
    expect(ops.filter((op) => op.adquirido)).toHaveLength(1);
    expect(e.locks.every((l) => l?.mode === 'pessimistic_write')).toBe(true);
    expect(e.touched.every((type) => type === CheckoutWgIntento)).toBe(true);
  });
  it('fallo de commit no deja un intento parcial y permite reintentar localmente', async () => {
    const e = memory();
    e.failNext();
    await expect(
      e.service.crear(OWNER, KEY, request(), snapshot()),
    ).rejects.toThrow('Fallo back');
    expect(e.count()).toBe(0);
    expect(
      (await e.service.crear(OWNER, KEY, request(), snapshot())).estado,
    ).toBe('COTIZADO');
    e.duplicate();
    expect(
      (await e.service.crear(OWNER, KEY, request(), snapshot())).estado,
    ).toBe('COTIZADO');
  });
  it('cotizacion vencida exige otro intento, no renueva la clave', async () => {
    const e = memory(),
      a = await e.service.crear(OWNER, KEY, request(), snapshot());
    e.advance(20000);
    expect(
      (await e.service.crear(OWNER, KEY, request(), snapshot())).estado,
    ).toBe('VENCIDO');
    expect((await e.service.iniciarReserva(a.id, OWNER)).adquirido).toBe(false);
    expect(
      (await e.service.iniciarPreparacionPago(a.id, OWNER)).adquirido,
    ).toBe(false);
  });
  it.each(['online', 'transfer'] as const)(
    'no prepara %s antes de reserva confirmada',
    async (medio) => {
      const e = memory(),
        a = await e.service.crear(
          OWNER,
          KEY,
          { ...request(), medio },
          snapshot(),
        );
      expect(
        (await e.service.iniciarPreparacionPago(a.id, OWNER)).adquirido,
      ).toBe(false);
      await e.service.iniciarReserva(a.id, OWNER);
      expect(
        (await e.service.iniciarPreparacionPago(a.id, OWNER)).adquirido,
      ).toBe(false);
    },
  );
  it.each([{}, { status: 503, cuerpo: { ocupado: true } }, { status: 429 }])(
    'resultado reserva incierto %j no se toma como fallo definitivo',
    async (response) => {
      const e = memory(),
        a = await e.service.crear(OWNER, KEY, request(), snapshot());
      const op = await e.service.iniciarReserva(a.id, OWNER);
      expect(
        (await e.service.registrarReserva(a.id, OWNER, op.token!, response))
          .estado,
      ).toBe('RESERVA_INCIERTA');
      expect((await e.service.iniciarReserva(a.id, OWNER)).adquirido).toBe(
        false,
      );
      expect(
        (await e.service.iniciarPreparacionPago(a.id, OWNER)).adquirido,
      ).toBe(false);
    },
  );
  it('lease vencido por crash conserva incertidumbre; solo permite consulta con token nuevo', async () => {
    const e = memory(),
      a = await e.service.crear(OWNER, KEY, request(), snapshot());
    const old = await e.service.iniciarReserva(a.id, OWNER);
    e.advance(30001);
    const next = await e.service.iniciarConciliacionReserva(a.id, OWNER);
    expect(next.adquirido).toBe(true);
    await e.service.registrarReserva(
      a.id,
      OWNER,
      old.token!,
      reservation(a.externalId),
    );
    expect((await e.service.consultar(a.id, OWNER)).estado).toBe(
      'RESERVA_INCIERTA',
    );
    const confirmed = await e.service.registrarReserva(
      a.id,
      OWNER,
      next.token!,
      reservation(a.externalId),
    );
    expect(confirmed.estado).toBe('RESERVADO');
    expect(
      (await e.service.iniciarPreparacionPago(a.id, OWNER)).adquirido,
    ).toBe(true);
  });
  it.each([
    { estado: 'recibido' },
    { estado: 'facturado' },
    { estado: 'entregado' },
    { caminoViejo: true },
    { reservaVence: null },
    { reservaVence: '2026-02-30 12:00:00' },
    { pedido: { id: 1, origen: 'tienda', externalId: 'otro' } },
    { pagoAVerificar: true },
  ])('no permite pagar por respuesta insuficiente %j', async (patch) => {
    const e = memory(),
      a = await e.service.crear(OWNER, KEY, request(), snapshot()),
      op = await e.service.iniciarReserva(a.id, OWNER);
    const r = await e.service.registrarReserva(
      a.id,
      OWNER,
      op.token!,
      reservation(a.externalId, patch),
    );
    expect(r.estado).not.toBe('RESERVADO');
    expect(
      (await e.service.iniciarPreparacionPago(a.id, OWNER)).adquirido,
    ).toBe(false);
  });
  it('422 noHay confirma rechazo; pago guardado exige revision sin reintentar ALTA', async () => {
    for (const pagoGuardado of [false, true]) {
      const e = memory(),
        a = await e.service.crear(OWNER, KEY, request(), snapshot()),
        op = await e.service.iniciarReserva(a.id, OWNER);
      const r = await e.service.registrarReserva(a.id, OWNER, op.token!, {
        status: 422,
        cuerpo: { detalle: { noHay: true, pagoGuardado } },
      });
      expect(r.estado).toBe(pagoGuardado ? 'REVISION' : 'RESERVA_RECHAZADA');
      expect(
        (await e.service.iniciarPreparacionPago(a.id, OWNER)).adquirido,
      ).toBe(false);
    }
  });
  it('reserva vencida/expirada no libera ni habilita pago', async () => {
    const e = await reserved();
    e.advance(15 * 60000);
    expect(
      (await e.service.iniciarPreparacionPago(e.row.id, OWNER)).adquirido,
    ).toBe(false);
    expect((await e.service.consultar(e.row.id, OWNER)).estado).toBe('VENCIDO');
  });
  it('respuesta repetida es idempotente; cambio de contenido exige conciliacion explicita', async () => {
    const e = await reserved();
    expect(
      (
        await e.service.registrarReserva(
          e.row.id,
          OWNER,
          e.reservaToken,
          reservation(e.row.externalId),
        )
      ).estado,
    ).toBe('RESERVADO');
    await expect(
      e.service.registrarReserva(
        e.row.id,
        OWNER,
        e.reservaToken,
        reservation(e.row.externalId, { reservaMinutos: 20 }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  it('fallo persistiendo reserva no pierde token y acepta el mismo resultado al recuperarse', async () => {
    const e = memory(),
      a = await e.service.crear(OWNER, KEY, request(), snapshot()),
      op = await e.service.iniciarReserva(a.id, OWNER);
    e.failNext();
    await expect(
      e.service.registrarReserva(
        a.id,
        OWNER,
        op.token!,
        reservation(a.externalId),
      ),
    ).rejects.toThrow();
    expect(
      (
        await e.service.registrarReserva(
          a.id,
          OWNER,
          op.token!,
          reservation(a.externalId),
        )
      ).estado,
    ).toBe('RESERVADO');
  });
  it('pago en curso solo se adquiere una vez y queda incierto tras crash', async () => {
    const e = await reserved(),
      op = await e.service.iniciarPreparacionPago(e.row.id, OWNER);
    expect(op.adquirido).toBe(true);
    expect(
      (await e.service.iniciarPreparacionPago(e.row.id, OWNER)).adquirido,
    ).toBe(false);
    e.advance(30001);
    expect((await e.service.consultar(e.row.id, OWNER)).estado).toBe(
      'PAGO_INCIERTO',
    );
    expect(
      (await e.service.iniciarPreparacionPago(e.row.id, OWNER)).adquirido,
    ).toBe(false);
    const read = await e.service.iniciarConciliacionPago(e.row.id, OWNER);
    expect(read.adquirido).toBe(true);
    expect(read.operacion).toBe(op.operacion);
    await e.service.registrarPreparacionPago(
      e.row.id,
      OWNER,
      op.token!,
      preparado('vieja'),
    );
    expect((await e.service.consultar(e.row.id, OWNER)).estado).toBe(
      'PAGO_INCIERTO',
    );
    expect(
      (
        await e.service.registrarPreparacionPago(
          e.row.id,
          OWNER,
          read.token!,
          preparado('mock-intencion'),
        )
      ).estado,
    ).toBe('PAGO_PREPARADO');
  });
  it('resultado incierto nunca genera otra intencion, ni siquiera tras vencer reserva', async () => {
    const e = await reserved(),
      op = await e.service.iniciarPreparacionPago(e.row.id, OWNER);
    await e.service.registrarPreparacionPago(e.row.id, OWNER, op.token!, {
      tipo: 'INCIERTO',
    });
    e.advance(20 * 60000);
    expect(
      (await e.service.iniciarPreparacionPago(e.row.id, OWNER)).adquirido,
    ).toBe(false);
    const read = await e.service.iniciarConciliacionPago(e.row.id, OWNER);
    const result = await e.service.registrarPreparacionPago(
      e.row.id,
      OWNER,
      read.token!,
      preparado('mock-tardia'),
    );
    expect(result.estado).toBe('REVISION');
    expect(result.referenciaPago).toBe('mock-tardia');
  });
  it('pago preparado caduca para entrega; no vuelve a iniciarse ni se asume reembolso', async () => {
    const e = await reserved(),
      op = await e.service.iniciarPreparacionPago(e.row.id, OWNER);
    const result = preparado('mock-intencion');
    const a = await e.service.registrarPreparacionPago(
      e.row.id,
      OWNER,
      op.token!,
      result,
    );
    expect(a.estado).toBe('PAGO_PREPARADO');
    expect(
      await e.service.registrarPreparacionPago(
        e.row.id,
        OWNER,
        op.token!,
        result,
      ),
    ).toEqual(a);
    e.advance(15 * 60000);
    expect((await e.service.consultar(e.row.id, OWNER)).estado).toBe(
      'REVISION',
    );
    expect(
      (await e.service.iniciarPreparacionPago(e.row.id, OWNER)).adquirido,
    ).toBe(false);
  });
  it('fallo al persistir resultado de pago conserva operacion para repeticion segura', async () => {
    const e = await reserved(),
      op = await e.service.iniciarPreparacionPago(e.row.id, OWNER);
    e.failNext();
    await expect(
      e.service.registrarPreparacionPago(
        e.row.id,
        OWNER,
        op.token!,
        preparado('mock'),
      ),
    ).rejects.toThrow();
    expect(
      (
        await e.service.registrarPreparacionPago(
          e.row.id,
          OWNER,
          op.token!,
          preparado('mock'),
        )
      ).estado,
    ).toBe('PAGO_PREPARADO');
  });
  it('rechazo de preparacion se conserva para revision, sin regeneracion automatica', async () => {
    const e = await reserved(),
      op = await e.service.iniciarPreparacionPago(e.row.id, OWNER);
    expect(
      (
        await e.service.registrarPreparacionPago(e.row.id, OWNER, op.token!, {
          tipo: 'RECHAZADO_VERIFICADO',
        })
      ).estado,
    ).toBe('REVISION');
  });
  it('consulta no puede extender por si sola el reloj de una reserva ya confirmada', async () => {
    const e = await reserved();
    e.advance(1000);
    const before = await e.service.consultar(e.row.id, OWNER);
    expect(
      (await e.service.iniciarConciliacionReserva(e.row.id, OWNER)).adquirido,
    ).toBe(false);
    expect((await e.service.consultar(e.row.id, OWNER)).reservaVenceEnMs).toBe(
      before.reservaVenceEnMs,
    );
  });
});
