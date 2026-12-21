import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { Pedido } from '../../pedido/entities/pedido.entity';
import { ErpOutbox, type PayloadOutbox } from '../outbox/erp-outbox.entity';
import { ErpOutboxService } from '../outbox/erp-outbox.service';
import { CheckoutWgIntento } from './checkout-wg-intento.entity';
import {
  CheckoutWgPagoRegistro,
  type PagoVerificadoCheckoutWg,
} from './checkout-wg-financiero.entity';
import { CheckoutWgFinancieroService } from './checkout-wg-financiero.service';
import { CheckoutWgPagoService } from './checkout-wg-pago.service';
import { CobroFinancieroWgDeshabilitado } from './cobro-financiero-wg.port';
import { PagoWgDeshabilitado } from './pago-wg.port';
import type { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import type { RespuestaD2Wg } from '../wg/wg-d2-contracts';
import type { CobroWg } from '../wg/wg-payment';
import { CobroFinancieroWgPrueba } from './cobro-financiero-wg-prueba.adapter';
import { WgApiError } from '../wg/wg-api-error';
import { evaluarConciliacionCobroWg } from './conciliacion-cobro-wg';

const ID = '11111111-1111-4111-8111-111111111111';
const PREP = '22222222-2222-4222-8222-222222222222';
const EXT = 'test-' + 'a'.repeat(32);
const hash = (...v: unknown[]) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
const evento = (
  extra: Partial<PagoVerificadoCheckoutWg> = {},
): PagoVerificadoCheckoutWg => ({
  intentoId: ID,
  externalId: EXT,
  operacion: 'test-nave-cobro-1',
  referencia: 'test-ref-1',
  operacionPreparacion: PREP,
  medio: 'NAVE',
  tarjeta: 'credito',
  moneda: 'ARS',
  importeCentavos: '10001',
  acreditado: true,
  identidadVerificada: true,
  ...extra,
});
const ok = () => ({
  status: 200,
  cuerpo: {
    pedido: { id: 7, origen: 'tienda', externalId: EXT },
    estado: 'facturado',
    factura: { tipo: 'FX', comprobante: 'X 00001 00000001', total: '100.01' },
    saldo: '0.00',
  },
});

/** MOCK_LOCAL transaccional, NO prueba de locks/InnoDB real.
 * Serializa TX, valida UNIQUE/FK y permite perder ACK antes/despues de COMMIT.
 * Cada TX trabaja con copia; una excepcion descarta todos sus cambios.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/require-await -- Adaptador ORM dinamico solo del simulador; no se usa fuera de estos tests. */
class BackSimulado {
  tablas = new Map<any, any[]>([
    [
      CheckoutWgIntento,
      [
        {
          id: ID,
          external_id: EXT,
          estado: 'PAGO_PREPARADO',
          pago: { operacion: PREP, referencia: 'test-intencion-1' },
          total_centavos: '10001',
          reserva: { venceEnMs: '1' },
          error: null,
          actualizado_ms: '1',
        },
      ],
    ],
    [
      Pedido,
      [
        {
          id: 1,
          external_id: EXT,
          erp_camino: 'WG',
          estado: 'PENDIENTE',
          total: 100,
        },
      ],
    ],
    [ErpOutbox, []],
    [CheckoutWgPagoRegistro, []],
  ]);
  now = 1797422400000;
  fallos: ('antes' | 'despues' | null)[] = [];
  falloGuardar: any = null;
  private cola = Promise.resolve();
  rows<T>(tipo: new () => T): T[] {
    return this.tablas.get(tipo)! as T[];
  }
  transaction = jest.fn(async (_isolation: unknown, work: any) => {
    let soltar!: () => void;
    const anterior = this.cola;
    this.cola = new Promise<void>((resolve) => {
      soltar = resolve;
    });
    await anterior;
    const estado = new Map(
      [...this.tablas].map(([tipo, rows]) => [tipo, structuredClone(rows)]),
    );
    const fallo = this.fallos.shift();
    const coincide = (row: any, where: any) =>
      (Array.isArray(where) ? where : [where]).some((w) =>
        Object.entries(w).every(([k, v]) => row[k] === v),
      );
    const manager = {
      query: async () => [{ ahora: String(this.now) }],
      findOne: async (tipo: any, opts: any) =>
        estado.get(tipo)!.find((row) => coincide(row, opts.where)) ?? null,
      find: async (tipo: any, opts: any) =>
        estado.get(tipo)!.filter((row) => coincide(row, opts.where)),
      create: (_tipo: any, row: any) => ({ ...row }),
      save: async (tipo: any, row: any) => {
        if (tipo === this.falloGuardar) throw Error('fallo antes de guardar');
        const rows = estado.get(tipo)!;
        if (tipo === ErpOutbox && !row.id)
          row.id = Math.max(0, ...rows.map((r) => r.id)) + 1;
        const unique =
          tipo === CheckoutWgPagoRegistro
            ? ['clave_operacion', 'clave_referencia', 'outbox_id']
            : tipo === ErpOutbox
              ? ['clave', 'clave_pago']
              : [];
        if (
          rows.some(
            (r) =>
              r.id !== row.id &&
              unique.some((k) => row[k] != null && r[k] === row[k]),
          )
        ) {
          throw Object.assign(Error('duplicado'), { code: 'ER_DUP_ENTRY' });
        }
        if (tipo === CheckoutWgPagoRegistro) {
          for (const [col, ref] of [
            ['intento_id', CheckoutWgIntento],
            ['pedido_id', Pedido],
            ['outbox_id', ErpOutbox],
            ['conflicto_con', CheckoutWgPagoRegistro],
          ] as const) {
            if (
              row[col] !== null &&
              !estado.get(ref)!.some((r) => r.id === row[col])
            )
              throw Error('FK');
          }
        }
        const i = rows.findIndex((r) => r.id === row.id);
        if (i < 0) rows.push(row);
        else rows[i] = row;
        return row;
      },
    };
    try {
      const result = await work(manager);
      if (fallo === 'antes') throw Error('conexion perdida antes de COMMIT');
      this.tablas = new Map(
        [...estado].map(([tipo, rows]) => [tipo, structuredClone(rows)]),
      );
      if (fallo === 'despues') throw Error('COMMIT aplicado, ACK perdido');
      return result;
    } finally {
      soltar();
    }
  });
}
/* eslint-enable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/require-await */
function setup() {
  const back = new BackSimulado();
  const port = {
    habilitado: true,
    maximoEnVueloMs: 30_000,
    enviar: jest
      .fn<Promise<RespuestaD2Wg>, [string, CobroWg]>()
      .mockResolvedValue(ok()),
    consultar: jest
      .fn<Promise<RespuestaD2Wg>, [string, string]>()
      .mockResolvedValue(ok()),
  };
  const nuevo = () =>
    new CheckoutWgFinancieroService(back as unknown as DataSource, port);
  const service = nuevo();
  return {
    back,
    port,
    service,
    nuevo,
    pago: () => back.rows(CheckoutWgPagoRegistro)[0],
    op: () =>
      back.rows(ErpOutbox)[0] as ErpOutbox & {
        payload: Extract<PayloadOutbox, { tipo: 'COBRO' }>;
      },
    avanzar: (ms = 1_000_000) => {
      back.now += ms;
    },
  };
}

/** Servicio V5 real + adaptador real bajo prueba; ORM y transporte simulados. */
function setupCobroPrueba() {
  const base = setup();
  const client = {
    identidad: jest.fn().mockResolvedValue({
      nombre: 'tienda-prueba',
      origen: 'tienda',
      permisos: ['pedidos'],
    }),
    consultarPedido: jest
      .fn<Promise<unknown>, [string]>()
      .mockResolvedValue(ok().cuerpo),
    registrarCobro: jest
      .fn<Promise<unknown>, [string, CobroWg]>()
      .mockResolvedValue(ok().cuerpo),
  };
  const nuevoAdaptado = () =>
    new CheckoutWgFinancieroService(
      base.back as unknown as DataSource,
      new CobroFinancieroWgPrueba(client, true),
    );
  return { ...base, client, nuevoAdaptado, service: nuevoAdaptado() };
}

describe('V5 + adaptador cobro WG PRUEBA: integracion exclusivamente simulada', () => {
  it.each([
    {},
    {
      ...ok().cuerpo,
      pedido: { ...ok().cuerpo.pedido, externalId: 'test-' + 'b'.repeat(32) },
    },
  ])(
    '200 sin correspondencia deja incertidumbre, nunca aprueba ni repite POST',
    async (cuerpo) => {
      const e = setupCobroPrueba();
      e.client.registrarCobro.mockResolvedValue(cuerpo);
      await e.service.registrarVerificado(evento());
      await e.service.despachar(e.pago().id);
      expect(e.pago()).toMatchObject({
        estado: 'INCIERTO_WG',
        recibido_wg: false,
      });
      expect(e.op()).toMatchObject({
        estado: 'PENDIENTE',
        accion: 'V5_CONCILIAR',
      });
      e.avanzar();
      await e.nuevoAdaptado().despachar(e.pago().id);
      expect(e.client.registrarCobro).toHaveBeenCalledTimes(1);
      expect(e.back.rows(Pedido)[0].estado).toBe('PENDIENTE');
    },
  );
  it.each([
    {
      status: 200,
      cuerpo: ok().cuerpo,
      estado: 'RECIBIDO_WG',
      outbox: 'PENDIENTE',
    },
    {
      status: 404,
      cuerpo: { detalle: { pagoGuardado: true } },
      estado: 'GUARDADO_WG',
      outbox: 'PENDIENTE',
    },
    {
      status: 422,
      cuerpo: { detalle: { pagoGuardado: true } },
      estado: 'REVISION',
      outbox: 'REVISION',
    },
    {
      status: 422,
      cuerpo: { detalle: { pagadoSinStock: true } },
      estado: 'REVISION',
      outbox: 'REVISION',
    },
    { status: 423, cuerpo: {}, estado: 'PENDIENTE_WG', outbox: 'PENDIENTE' },
    { status: 429, cuerpo: {}, estado: 'INCIERTO_WG', outbox: 'PENDIENTE' },
    { status: 500, cuerpo: {}, estado: 'INCIERTO_WG', outbox: 'PENDIENTE' },
    { status: 502, cuerpo: {}, estado: 'INCIERTO_WG', outbox: 'PENDIENTE' },
    { status: 503, cuerpo: {}, estado: 'INCIERTO_WG', outbox: 'PENDIENTE' },
    { status: 504, cuerpo: {}, estado: 'INCIERTO_WG', outbox: 'PENDIENTE' },
  ])(
    'persiste y conserva correlacion para HTTP $status',
    async ({ status, cuerpo, estado, outbox }) => {
      const e = setupCobroPrueba();
      if (status !== 200)
        e.client.registrarCobro.mockRejectedValue(
          new WgApiError('ambiguo', 'ficticio', status, cuerpo),
        );
      await e.service.registrarVerificado(evento());
      const original = structuredClone(e.back.rows(Pedido));
      const id = e.pago().id,
        outboxId = e.op().id;
      await e.service.despachar(id);
      expect(e.pago()).toMatchObject({
        estado,
        id,
        intento_id: ID,
        pedido_id: 1,
        outbox_id: outboxId,
      });
      expect(e.op().estado).toBe(outbox);
      expect(e.client.registrarCobro).toHaveBeenCalledWith(EXT, {
        medio: 'NAVE',
        tarjeta: 'credito',
        operacion: evento().operacion,
        importe: '100.01',
      });
      expect(e.back.rows(Pedido)).toEqual(original);
      expect(e.back.rows(ErpOutbox)).toHaveLength(1);
      expect(e.back.rows(CheckoutWgPagoRegistro)).toHaveLength(1);
      if ([404, 422].includes(status)) {
        e.avanzar();
        await e.nuevoAdaptado().despachar(id);
        expect(e.client.registrarCobro).toHaveBeenCalledTimes(1);
        expect(e.pago().recibido_wg).toBe(true);
      }
      if (status === 200) {
        const observacion = evaluarConciliacionCobroWg(evento(), {
          status: 200,
          cuerpo,
        });
        expect(observacion.aplicadoConfirmado).toBe(false);
      }
    },
  );

  it('cierra la recepcion solo cuando cobros atribuye exactamente la operacion', async () => {
    const e = setupCobroPrueba();
    e.client.registrarCobro.mockResolvedValue({
      ...ok().cuerpo,
      cobros: [
        {
          numero: 'COBRO-WG-1',
          operacion: evento().operacion,
          importe: '100.01',
          medio: 'NAVE',
        },
      ],
    });
    await e.service.registrarVerificado(evento());
    const result = await e.service.despachar(e.pago().id);
    expect(result).toMatchObject({ aplicadoConfirmado: true });
    expect(e.op()).toMatchObject({
      estado: 'COMPLETADA',
      ultimo_motivo: 'operacion_aplicada_confirmada',
    });
    expect(e.back.rows(Pedido)[0].estado).toBe('PENDIENTE');
  });

  it('16 avisos y 12 despachadores conservan un unico envio y una identidad', async () => {
    const e = setupCobroPrueba();
    await Promise.all(
      Array.from({ length: 16 }, () =>
        e.nuevoAdaptado().registrarVerificado(evento()),
      ),
    );
    await Promise.all(
      Array.from({ length: 12 }, () =>
        e.nuevoAdaptado().despachar(e.pago().id),
      ),
    );
    expect(e.client.registrarCobro).toHaveBeenCalledTimes(1);
    expect(e.back.rows(ErpOutbox)).toHaveLength(1);
    expect(e.back.rows(CheckoutWgPagoRegistro)).toHaveLength(1);
    expect(e.back.rows(Pedido)[0].estado).toBe('PENDIENTE');
  });

  it.each(['reclamo', 'finalizacion'])(
    'COMMIT con ACK perdido en %s no repite POST',
    async (fase) => {
      const e = setupCobroPrueba();
      await e.service.registrarVerificado(evento());
      if (fase === 'reclamo') e.back.fallos = ['despues'];
      else
        e.client.registrarCobro.mockImplementation(() => {
          e.back.fallos = ['despues'];
          return Promise.resolve(ok().cuerpo);
        });
      await expect(e.service.despachar(e.pago().id)).resolves.toMatchObject({
        persistido: true,
      });
      await e.nuevoAdaptado().despachar(e.pago().id);
      expect(e.client.registrarCobro).toHaveBeenCalledTimes(1);
      expect(e.pago().estado).toBe('RECIBIDO_WG');
    },
  );

  it('timeout despues de guardar remotamente: reinicia y solo consulta; saldo cero no cierra conciliacion', async () => {
    const e = setupCobroPrueba();
    e.client.registrarCobro.mockRejectedValue(
      Error('timeout simulado despues de guardar'),
    );
    await e.service.registrarVerificado(evento());
    await e.service.despachar(e.pago().id);
    expect(e.op().accion).toBe('V5_CONCILIAR');
    e.avanzar();
    await e.nuevoAdaptado().despachar(e.pago().id);
    expect(e.client.registrarCobro).toHaveBeenCalledTimes(1);
    expect(e.client.consultarPedido.mock.calls).toEqual([[EXT], [EXT]]);
    expect(e.pago()).toMatchObject({
      estado: 'REVISION',
      ultimo_motivo: 'consulta_no_atribuye_la_operacion',
    });
    expect(e.back.rows(Pedido)[0].estado).toBe('PENDIENTE');
  });

  it('base cae despues de HTTP: lease vencido obliga a GET con misma identidad V5', async () => {
    const e = setupCobroPrueba();
    await e.service.registrarVerificado(evento());
    e.client.registrarCobro.mockImplementation(() => {
      e.back.fallos = ['antes', 'antes', 'antes'];
      return Promise.resolve(ok().cuerpo);
    });
    await expect(e.service.despachar(e.pago().id)).rejects.toMatchObject({
      status: 503,
    });
    expect(e.op().estado).toBe('PROCESANDO');
    e.avanzar();
    await e.nuevoAdaptado().despachar(e.pago().id);
    expect(e.client.registrarCobro).toHaveBeenCalledTimes(1);
    expect(e.op().payload.cuerpo?.operacion).toBe(evento().operacion);
    expect(e.pago().external_id).toBe(EXT);
    expect(e.back.rows(CheckoutWgPagoRegistro)).toHaveLength(1);
  });

  it('el lease cubre toda la llamada declarada y no permite un segundo reclamo a los 30 s', async () => {
    const e = setup();
    let resolver!: (value: RespuestaD2Wg) => void;
    e.port.enviar.mockReturnValue(
      new Promise<RespuestaD2Wg>((resolve) => {
        resolver = resolve;
      }),
    );
    await e.service.registrarVerificado(evento());
    const primero = e.service.despachar(e.pago().id);
    while (e.port.enviar.mock.calls.length === 0) await Promise.resolve();
    expect(e.op().vence_lease).not.toBeNull();
    expect(e.op().vence_lease!.getTime() - e.back.now).toBe(45_000);
    e.avanzar(30_001);
    await expect(e.nuevo().despachar(e.pago().id)).resolves.toEqual({
      adquirido: false,
    });
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
    resolver(ok());
    await primero;
  });

  it('respeta Retry-After y reintenta 409 bloqueo con el mismo cuerpo y operacion', async () => {
    const e = setup();
    e.port.enviar
      .mockResolvedValueOnce({
        status: 503,
        cuerpo: { ocupado: true },
        retryAfterMs: 120_000,
      })
      .mockResolvedValueOnce({ status: 409, cuerpo: { bloqueo: true } })
      .mockResolvedValue(ok());
    await e.service.registrarVerificado(evento());
    const cuerpo = structuredClone(e.op().payload.cuerpo);
    await e.service.despachar(e.pago().id);
    e.avanzar(119_999);
    await e.nuevo().despachar(e.pago().id);
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
    e.avanzar(1);
    await e.nuevo().despachar(e.pago().id);
    expect(e.op()).toMatchObject({ estado: 'PENDIENTE', accion: 'V5_ENVIAR' });
    e.avanzar();
    await e.nuevo().despachar(e.pago().id);
    expect(e.port.enviar.mock.calls).toEqual([
      [EXT, cuerpo],
      [EXT, cuerpo],
      [EXT, cuerpo],
    ]);
  });

  it('operacionYaAplicada con contenido distinto exige revision y no reenvia', async () => {
    const e = setup();
    e.port.enviar.mockResolvedValue({
      status: 409,
      cuerpo: { operacionYaAplicada: true },
    });
    await e.service.registrarVerificado(evento());
    await e.service.despachar(e.pago().id);
    expect(e.pago()).toMatchObject({
      estado: 'REVISION',
      ultimo_motivo: 'operacion_ya_aplicada_con_contenido_distinto',
    });
    e.avanzar();
    await e.nuevo().despachar(e.pago().id);
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
  });

  it.each([423, 429])(
    'HTTP %s conserva cuerpo; backoff y reintento sin cambiar identidad',
    async (status) => {
      const e = setupCobroPrueba();
      e.client.registrarCobro.mockRejectedValueOnce(
        new WgApiError('recuperable', 'ficticio', status, {}),
      );
      await e.service.registrarVerificado(evento());
      await e.service.despachar(e.pago().id);
      const cuerpo = structuredClone(e.op().payload.cuerpo);
      await e.nuevoAdaptado().despachar(e.pago().id);
      expect(e.client.registrarCobro).toHaveBeenCalledTimes(1);
      e.avanzar();
      await e.nuevoAdaptado().despachar(e.pago().id);
      expect(e.client.registrarCobro.mock.calls).toEqual([
        [EXT, cuerpo],
        [EXT, cuerpo],
      ]);
      expect(e.pago().estado).toBe('RECIBIDO_WG');
    },
  );
});

describe('V5 financiero: atomicidad e identidades (simulado)', () => {
  it('conecta coordinador, intento, pedido WG y outbox; no necesita proveedores habilitados', async () => {
    const e = setup();
    e.port.habilitado = false;
    const coordinador = new CheckoutWgPagoService(
      {} as unknown as CheckoutWgIntentoService,
      new PagoWgDeshabilitado(),
      e.service,
    );
    const antes = structuredClone(e.back.rows(Pedido));
    await coordinador.registrarVerificado(evento());
    expect(e.pago()).toMatchObject({
      intento_id: ID,
      pedido_id: 1,
      outbox_id: 1,
      importe_centavos: '10001',
      estado: 'PENDIENTE_WG',
    });
    expect(e.op()).toMatchObject({
      accion: 'V5_ENVIAR',
      estado: 'PENDIENTE',
      tipo: 'COBRO',
      payload: {
        cuerpo: { importe: '100.01', operacion: 'test-nave-cobro-1' },
      },
    });
    expect(e.back.rows(CheckoutWgIntento)[0]).toMatchObject({
      estado: 'REVISION',
      pago: { operacion: PREP },
    });
    expect(e.back.rows(Pedido)).toEqual(antes);
    await expect(e.service.despachar(e.pago().id)).rejects.toMatchObject({
      status: 423,
    });
    expect(e.op().intentos).toBe(0);
    expect(e.port.enviar).not.toHaveBeenCalled();
  });
  it('16 webhooks simultaneos y replay tras reinicio producen un registro y un COBRO', async () => {
    const e = setup();
    const results = await Promise.all(
      Array.from({ length: 16 }, () => e.service.registrarVerificado(evento())),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    await e.nuevo().registrarVerificado(evento({ fueraDeTermino: true }));
    expect(e.back.rows(CheckoutWgPagoRegistro)).toHaveLength(1);
    expect(e.back.rows(ErpOutbox)).toHaveLength(1);
    expect(e.back.rows(Pedido)).toHaveLength(1);
  });
  it.each(['antes', 'despues'] as const)(
    'recupera perdida %s de COMMIT sin duplicar',
    async (fallo) => {
      const e = setup();
      e.back.fallos = [fallo];
      await expect(
        e.service.registrarVerificado(evento()),
      ).resolves.toMatchObject({ estado: 'PENDIENTE_WG' });
      expect(e.back.rows(ErpOutbox)).toHaveLength(1);
      expect(e.back.rows(CheckoutWgPagoRegistro)).toHaveLength(1);
    },
  );
  it('no confirma webhook si los tres COMMIT fallan; replay puede recuperarlo', async () => {
    const e = setup();
    e.back.fallos = ['antes', 'antes', 'antes'];
    await expect(e.service.registrarVerificado(evento())).rejects.toMatchObject(
      { status: 503 },
    );
    expect(e.back.rows(CheckoutWgPagoRegistro)).toHaveLength(0);
    expect(e.back.rows(ErpOutbox)).toHaveLength(0);
    expect(e.back.rows(CheckoutWgIntento)[0].estado).toBe('PAGO_PREPARADO');
    await e.nuevo().registrarVerificado(evento());
    expect(e.back.rows(ErpOutbox)).toHaveLength(1);
  });
  it('fallar al guardar intento revierte ledger y outbox juntos', async () => {
    const e = setup();
    e.back.falloGuardar = CheckoutWgIntento;
    await expect(e.service.registrarVerificado(evento())).rejects.toMatchObject(
      { status: 503 },
    );
    expect(e.back.rows(CheckoutWgPagoRegistro)).toHaveLength(0);
    expect(e.back.rows(ErpOutbox)).toHaveLength(0);
  });
  it.each([
    { importeCentavos: '10002' },
    { referencia: 'test-ref-distinta' },
    { operacion: 'test-operacion-distinta' },
  ])(
    'cuarentena de evidencia contradictoria %j, sin segundo envio',
    async (cambio) => {
      const e = setup();
      await e.service.registrarVerificado(evento());
      const original = structuredClone(e.pago().evidencia);
      await e.service.registrarVerificado(evento(cambio));
      await e.service.registrarVerificado(evento(cambio));
      expect(e.back.rows(CheckoutWgPagoRegistro)).toHaveLength(2);
      expect(e.pago().evidencia).toEqual(original);
      expect(
        e.back
          .rows(CheckoutWgPagoRegistro)
          .every((r) => r.estado === 'REVISION'),
      ).toBe(true);
      expect(e.back.rows(ErpOutbox).every((r) => r.estado === 'REVISION')).toBe(
        true,
      );
      await e.service.recuperar(e.pago().id);
      await e.service.despachar(e.pago().id);
      expect(e.port.enviar).not.toHaveBeenCalled();
    },
  );
  it('operacion es la unica clave: cambiar medio y referencia queda en conflicto', async () => {
    const e = setup();
    await e.service.registrarVerificado(evento());
    await e.service.registrarVerificado(
      evento({
        medio: 'TRANSFERENCIA',
        referencia: 'test-ref-transferencia',
        tarjeta: undefined,
      }),
    );
    const pagos = e.back.rows(CheckoutWgPagoRegistro);
    expect(pagos).toHaveLength(2);
    expect(pagos[1]).toMatchObject({
      conflicto_con: pagos[0].id,
      estado: 'REVISION',
      ultimo_motivo: 'evidencia_financiera_conflictiva',
    });
    expect(e.back.rows(ErpOutbox).every((op) => op.estado === 'REVISION')).toBe(
      true,
    );
    await e.service.despachar(pagos[0].id);
    await e.service.despachar(pagos[1].id);
    expect(e.port.enviar).not.toHaveBeenCalled();
  });
  it('conserva cobros parciales distintos sin sumar ni aprobar el pedido', async () => {
    const e = setup();
    await e.service.registrarVerificado(evento({ importeCentavos: '4000' }));
    await e.service.registrarVerificado(
      evento({
        importeCentavos: '6001',
        operacion: 'test-parcial-2',
        referencia: 'test-ref-2',
      }),
    );
    expect(
      e.back.rows(CheckoutWgPagoRegistro).map((r) => r.importe_centavos),
    ).toEqual(['4000', '6001']);
    expect(e.back.rows(Pedido)[0].estado).toBe('PENDIENTE');
  });
  it('retiene atomicamente un importe que el verificador marco para revision', async () => {
    const e = setup();
    await e.service.registrarVerificado(
      evento({
        importeCentavos: '9999',
        revisionVerificacion: 'IMPORTE_NO_COINCIDE',
      }),
    );
    expect(e.pago()).toMatchObject({
      estado: 'REVISION',
      ultimo_motivo: 'importe_verificado_distinto_de_cotizacion',
      importe_centavos: '9999',
    });
    expect(e.op()).toMatchObject({
      estado: 'REVISION',
      ultimo_motivo: 'importe_verificado_distinto_de_cotizacion',
    });
    await e.service.despachar(e.pago().id);
    expect(e.port.enviar).not.toHaveBeenCalled();
  });
  it('pago tardio con reserva vencida se conserva y despacha sin reservar otra vez', async () => {
    const e = setup();
    e.back.rows(CheckoutWgIntento)[0].estado = 'VENCIDO';
    await e.service.registrarVerificado(evento({ fueraDeTermino: true }));
    await e.service.despachar(e.pago().id);
    expect(e.op().payload.evento.fueraDeTermino).toBe(true);
    expect(e.back.rows(ErpOutbox).map((r) => r.tipo)).toEqual(['COBRO']);
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
  });
  it('intento faltante queda durable en REVISION y recupera su referencia luego', async () => {
    const e = setup();
    const intento = e.back.rows(CheckoutWgIntento).pop()!;
    await e.service.registrarVerificado(evento());
    expect(e.pago()).toMatchObject({ estado: 'REVISION', intento_id: null });
    e.back.rows(CheckoutWgIntento).push(intento);
    await e.nuevo().recuperar(e.pago().id);
    expect(e.pago()).toMatchObject({ estado: 'PENDIENTE_WG', intento_id: ID });
    expect(e.back.rows(ErpOutbox)).toHaveLength(1);
  });
  it('pedido local ausente no pierde fondos ni crea ALTA; se vincula luego', async () => {
    const e = setup();
    const pedido = e.back.rows(Pedido).pop()!;
    await e.service.registrarVerificado(evento());
    expect(e.pago()).toMatchObject({ estado: 'PENDIENTE_WG', pedido_id: null });
    expect(e.op().pedido_id).toBeNull();
    e.back.rows(Pedido).push(pedido);
    await e.service.recuperar(e.pago().id);
    expect(e.pago().pedido_id).toBe(1);
    expect(e.op().pedido_id).toBe(1);
  });
  it.each(['NG', 'duplicado', 'preparacion'] as const)(
    'bloquea relacion no inequivoca %s',
    async (caso) => {
      const e = setup();
      if (caso === 'NG') e.back.rows(Pedido)[0].erp_camino = 'NG';
      if (caso === 'duplicado')
        e.back.rows(Pedido).push({ ...e.back.rows(Pedido)[0], id: 2 });
      if (caso === 'preparacion')
        e.back.rows(CheckoutWgIntento)[0].pago!.operacion = 'otro';
      const pedidos = structuredClone(e.back.rows(Pedido));
      await e.service.registrarVerificado(evento());
      expect(e.pago().estado).toBe('REVISION');
      await e.service.despachar(e.pago().id);
      expect(e.back.rows(Pedido)).toEqual(pedidos);
      expect(e.port.enviar).not.toHaveBeenCalled();
    },
  );
  it('importe superior al entero seguro conserva todos los digitos y no se envia', async () => {
    const e = setup();
    const importe = '90071992547409931234567890123456';
    await e.service.registrarVerificado(evento({ importeCentavos: importe }));
    expect(e.pago().importe_centavos).toBe(importe);
    expect(e.op().payload.evento.importeCentavos).toBeNull();
    expect(e.op().payload.evento.importeOriginal).toBe(
      '900719925474099312345678901234.56',
    );
    expect(e.pago().estado).toBe('REVISION');
  });
  it('no toma identidad ya registrada por otro flujo ni modifica su outbox', async () => {
    const e = setup();
    const viejo = {
      id: 55,
      clave: hash('WG', 'COBRO', evento().operacion),
      clave_pago: hash('NAVE', evento().referencia),
      estado: 'COMPLETADA',
      accion: 'ENVIAR',
    };
    e.back.rows(ErpOutbox).push(structuredClone(viejo) as ErpOutbox);
    await e.service.registrarVerificado(evento());
    await e.service.recuperar(e.pago().id);
    expect(e.pago().estado).toBe('REVISION');
    expect(e.back.rows(ErpOutbox)[0]).toEqual(viejo);
    await e.service.despachar(e.pago().id);
    expect(e.port.enviar).not.toHaveBeenCalled();
  });
  it.each([
    { acreditado: false },
    { identidadVerificada: false },
    { importeCentavos: 10001 },
    { moneda: 'USD', importeCentavos: '1.01' },
  ])('rechaza entrada no verificada o inexacta %j', async (cambio) => {
    const e = setup();
    await expect(
      e.service.registrarVerificado(
        evento(cambio as unknown as Partial<PagoVerificadoCheckoutWg>),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(e.back.transaction).not.toHaveBeenCalled();
  });
});

describe('V5 financiero: recuperacion y clasificacion HTTP (puerto MOCK)', () => {
  it('transferencia tardia usa la misma bandeja sin aprobar pedido ni tocar stock', async () => {
    const e = setup();
    const antes = structuredClone(e.back.rows(Pedido));
    await e.service.registrarVerificado(
      evento({
        medio: 'TRANSFERENCIA',
        tarjeta: undefined,
        fueraDeTermino: true,
      }),
    );
    await e.service.despachar(e.pago().id);
    expect(e.op().payload.cuerpo).toEqual({
      medio: 'TRANSFERENCIA',
      importe: '100.01',
      operacion: evento().operacion,
    });
    expect(e.back.rows(Pedido)).toEqual(antes);
  });
  it('excepcion de red deja consulta pendiente sin repetir el cobro', async () => {
    const e = setup();
    e.port.enviar.mockRejectedValue(Error('red interrumpida'));
    await e.service.registrarVerificado(evento());
    await e.service.despachar(e.pago().id);
    expect(e.op()).toMatchObject({
      estado: 'PENDIENTE',
      accion: 'V5_CONCILIAR',
    });
    e.avanzar();
    await e.nuevo().despachar(e.pago().id);
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
    expect(e.port.consultar).toHaveBeenCalledTimes(1);
  });
  it('404 sin pagoGuardado exige revision y nunca crea un pedido nuevo', async () => {
    const e = setup();
    e.port.enviar.mockResolvedValue({ status: 404 });
    await e.service.registrarVerificado(evento());
    await e.service.despachar(e.pago().id);
    expect(e.pago()).toMatchObject({ estado: 'REVISION', recibido_wg: false });
    expect(e.back.rows(Pedido)).toHaveLength(1);
    expect(e.back.rows(ErpOutbox).map((o) => o.tipo)).toEqual(['COBRO']);
  });
  it('un historico devuelto por WG queda en revision, nunca se transforma en alta', async () => {
    const e = setup();
    e.port.enviar.mockResolvedValue({
      ...ok(),
      cuerpo: { ...ok().cuerpo, caminoViejo: true },
    });
    await e.service.registrarVerificado(evento());
    await e.service.despachar(e.pago().id);
    expect(e.pago().estado).toBe('REVISION');
    expect(e.back.rows(Pedido)[0].erp_camino).toBe('WG');
    expect(e.back.rows(ErpOutbox).every((o) => o.tipo === 'COBRO')).toBe(true);
  });
  it('pagoGuardado en un 423 conserva recepcion y solo permite verificar despues', async () => {
    const e = setup();
    e.port.enviar.mockResolvedValue({
      status: 423,
      cuerpo: { detalle: { pagoGuardado: true } },
    });
    await e.service.registrarVerificado(evento());
    await e.service.despachar(e.pago().id);
    expect(e.pago()).toMatchObject({
      estado: 'GUARDADO_WG',
      recibido_wg: true,
    });
    expect(e.op().accion).toBe('V5_VERIFICAR');
    e.avanzar();
    await e.service.despachar(e.pago().id);
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
  });
  it.each([
    ok(),
    { status: 422, cuerpo: { detalle: { pagadoSinStock: true } } },
  ])(
    'conflicto durante HTTP conserva revision y senales financieras %j',
    async (respuesta) => {
      const e = setup();
      await e.service.registrarVerificado(evento());
      let responder!: (value: RespuestaD2Wg) => void;
      let iniciar!: () => void;
      const iniciado = new Promise<void>((r) => {
        iniciar = r;
      });
      e.port.enviar.mockImplementation(() => {
        iniciar();
        return new Promise((r) => {
          responder = r;
        });
      });
      const envio = e.service.despachar(e.pago().id);
      await iniciado;
      await e.nuevo().registrarVerificado(evento({ importeCentavos: '9999' }));
      responder(respuesta);
      await envio;
      expect(e.pago().estado).toBe('REVISION');
      expect(e.op().estado).toBe('REVISION');
      if (respuesta.status === 422) expect(e.pago().recibido_wg).toBe(true);
      expect(e.port.enviar).toHaveBeenCalledTimes(1);
    },
  );
  it('reintenta mas de 12 respuestas 423 conservando la misma identidad y sin perder pendiente', async () => {
    const e = setup();
    e.port.enviar.mockResolvedValue({ status: 423 });
    await e.service.registrarVerificado(evento());
    const id = e.pago().id;
    for (let i = 0; i < 14; i++) {
      await e.service.despachar(id);
      e.avanzar();
    }
    expect(e.op()).toMatchObject({
      estado: 'PENDIENTE',
      accion: 'V5_ENVIAR',
      intentos: 14,
    });
    expect(
      new Set(e.port.enviar.mock.calls.map((c) => JSON.stringify(c))).size,
    ).toBe(1);
    e.port.enviar.mockResolvedValue(ok());
    await e.service.despachar(id);
    expect(e.pago()).toMatchObject({
      recibido_wg: true,
      estado: 'RECIBIDO_WG',
    });
    expect(e.op()).toMatchObject({
      estado: 'PENDIENTE',
      accion: 'V5_VERIFICAR',
    });
    expect(e.back.rows(Pedido)[0].estado).toBe('PENDIENTE');
  });
  it('404 pagoGuardado consulta despues; saldo cero no atribuye el cobro ni aprueba', async () => {
    const e = setup();
    e.port.enviar.mockResolvedValue({
      status: 404,
      cuerpo: { detalle: { pagoGuardado: true } },
    });
    await e.service.registrarVerificado(evento());
    await e.service.despachar(e.pago().id);
    expect(e.pago()).toMatchObject({
      estado: 'GUARDADO_WG',
      recibido_wg: true,
    });
    expect(e.op()).toMatchObject({
      accion: 'V5_VERIFICAR',
      estado: 'PENDIENTE',
    });
    e.avanzar();
    const result = await e.service.despachar(e.pago().id);
    expect(result).toMatchObject({ aplicadoConfirmado: false });
    expect(e.port.consultar).toHaveBeenCalledWith(EXT, evento().operacion);
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
    expect(e.op().estado).toBe('PENDIENTE');
  });
  it.each([{}, { pagoGuardado: true }])(
    '422 pagadoSinStock exige revision y conserva fondos %j',
    async (extra) => {
      const e = setup();
      e.port.enviar.mockResolvedValue({
        status: 422,
        cuerpo: { detalle: { pagadoSinStock: true, ...extra } },
      });
      await e.service.registrarVerificado(evento());
      await e.service.despachar(e.pago().id);
      expect(e.pago()).toMatchObject({
        estado: 'REVISION',
        recibido_wg: true,
        ultimo_motivo: 'pagado_sin_stock',
      });
      await e.service.despachar(e.pago().id);
      expect(e.port.enviar).toHaveBeenCalledTimes(1);
      expect(e.back.rows(Pedido)[0].estado).toBe('PENDIENTE');
    },
  );
  it.each([401, 403, 409, 422])(
    'rechazo %s no se reenvia automaticamente',
    async (status) => {
      const e = setup();
      e.port.enviar.mockResolvedValue({
        status,
        cuerpo: { detalle: { pagoGuardado: true, pagoNoCubre: true } },
      });
      await e.service.registrarVerificado(evento());
      await e.service.despachar(e.pago().id);
      expect(e.pago()).toMatchObject({ estado: 'REVISION', recibido_wg: true });
      await e.service.recuperar(e.pago().id);
      expect(e.pago().estado).toBe('REVISION');
    },
  );
  it.each([{}, { status: 500 }, { status: 503 }, { status: 200, cuerpo: {} }])(
    'respuesta ambigua %j pasa a consulta, nunca repite POST',
    async (respuesta) => {
      const e = setup();
      e.port.enviar.mockResolvedValue(respuesta);
      await e.service.registrarVerificado(evento());
      await e.service.despachar(e.pago().id);
      expect(e.op()).toMatchObject({
        accion: 'V5_CONCILIAR',
        estado: 'PENDIENTE',
      });
      e.avanzar();
      await e.nuevo().despachar(e.pago().id);
      expect(e.port.enviar).toHaveBeenCalledTimes(1);
      expect(e.port.consultar).toHaveBeenCalledTimes(1);
      expect(e.pago().estado).toBe('REVISION');
    },
  );
  it.each([
    { status: 429 },
    { status: 503, cuerpo: { ocupado: true } },
    { status: 503, cuerpo: { sinBase: true } },
  ])(
    'rechazo temporal explicito %j permite mismo cobro mas tarde',
    async (respuesta) => {
      const e = setup();
      e.port.enviar.mockResolvedValue(respuesta);
      await e.service.registrarVerificado(evento());
      await e.service.despachar(e.pago().id);
      expect(e.op()).toMatchObject({
        estado: 'PENDIENTE',
        accion: 'V5_ENVIAR',
      });
      if (respuesta.status === 429)
        expect(
          e.op().proximo_intento.getTime() - e.back.now,
        ).toBeGreaterThanOrEqual(60_000);
      await e.service.despachar(e.pago().id);
      expect(e.port.enviar).toHaveBeenCalledTimes(1);
    },
  );
  it('perder ACK de COMMIT al reclamar no duplica ni pierde el reclamo propio', async () => {
    const e = setup();
    await e.service.registrarVerificado(evento());
    e.back.fallos = ['despues'];
    await expect(e.service.despachar(e.pago().id)).resolves.toMatchObject({
      persistido: true,
    });
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
    expect(e.op().intentos).toBe(1);
  });
  it('perder ACK de COMMIT final no repite HTTP ni borra el recibo', async () => {
    const e = setup();
    await e.service.registrarVerificado(evento());
    e.port.enviar.mockImplementation(() => {
      e.back.fallos = ['despues'];
      return Promise.resolve(ok());
    });
    await expect(e.service.despachar(e.pago().id)).resolves.toMatchObject({
      persistido: true,
    });
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
    expect(e.pago().estado).toBe('RECIBIDO_WG');
  });
  it('caida de base despues de HTTP conserva PROCESANDO; reinicio consulta sin reenviar', async () => {
    const e = setup();
    await e.service.registrarVerificado(evento());
    e.port.enviar.mockImplementation(() => {
      e.back.fallos = ['antes', 'antes', 'antes'];
      return Promise.resolve(ok());
    });
    await expect(e.service.despachar(e.pago().id)).rejects.toMatchObject({
      status: 503,
    });
    expect(e.op().estado).toBe('PROCESANDO');
    e.avanzar();
    await e.nuevo().despachar(e.pago().id);
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
    expect(e.port.consultar).toHaveBeenCalledTimes(1);
  });
  it('dos despachadores no envian dos veces y respuesta vieja no sobreescribe un reclamo nuevo', async () => {
    const e = setup();
    await e.service.registrarVerificado(evento());
    let responder!: (value: RespuestaD2Wg) => void;
    let empezado!: () => void;
    const listo = new Promise<void>((r) => {
      empezado = r;
    });
    e.port.enviar.mockImplementation(() => {
      empezado();
      return new Promise((r) => {
        responder = r;
      });
    });
    const primero = e.service.despachar(e.pago().id);
    await listo;
    await expect(e.nuevo().despachar(e.pago().id)).resolves.toEqual({
      adquirido: false,
    });
    e.avanzar();
    await e.nuevo().despachar(e.pago().id);
    responder(ok());
    await expect(primero).resolves.toMatchObject({ persistido: false });
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
    expect(e.port.consultar).toHaveBeenCalledTimes(1);
    expect(e.pago().estado).toBe('REVISION');
  });
  it('recibo remoto no se pierde ante un 423 o error de red posterior', async () => {
    const e = setup();
    e.port.enviar.mockResolvedValue({
      status: 404,
      cuerpo: { detalle: { pagoGuardado: true } },
    });
    await e.service.registrarVerificado(evento());
    await e.service.despachar(e.pago().id);
    for (const respuesta of [{ status: 423 }, {}]) {
      e.port.consultar.mockResolvedValue(respuesta);
      e.avanzar();
      await e.service.despachar(e.pago().id);
      expect(e.pago().recibido_wg).toBe(true);
      expect(e.op().accion).toBe('V5_VERIFICAR');
    }
    expect(e.port.enviar).toHaveBeenCalledTimes(1);
  });
  it('puerto instalado por defecto permanece deshabilitado', async () => {
    const port = new CobroFinancieroWgDeshabilitado();
    expect(port.habilitado).toBe(false);
    await expect(port.enviar()).rejects.toMatchObject({ status: 423 });
    await expect(port.consultar()).rejects.toMatchObject({ status: 423 });
  });
  it('el worker previo excluye acciones V5, incluso con lease vencido', async () => {
    const query = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const back = {
      getRepository: jest
        .fn()
        .mockReturnValue({ createQueryBuilder: () => query }),
    };
    await new ErpOutboxService(back as unknown as DataSource).reclamar();
    expect(query.andWhere).toHaveBeenCalledWith(
      "o.accion IN ('ENVIAR', 'CONCILIAR', 'VERIFICAR_PAGO')",
    );
  });
});
