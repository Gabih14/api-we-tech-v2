import { getDataSourceToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import {
  ReservaWgSimulada,
  reservado,
} from '../../../test/wg-cotizacion/reserva-wg-simulada';
import { CheckoutWgV3Service } from '../checkout-wg-v3/checkout-wg-v3.service';
import type { CheckoutWgIntento } from './checkout-wg-intento.entity';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgReservaService } from './checkout-wg-reserva.service';
import type {
  PresupuestoCongeladoWg,
  SolicitudIntentoPresupuestoWg,
} from './checkout-wg.types';
import { CheckoutWgReservaModule } from './checkout-wg-reserva.module';
import { ReservaWgDeshabilitada, ReservaWgPort } from './reserva-wg.port';

const NOW = Date.parse('2026-12-14T15:00:00Z');
const VENCE = '2026-12-14 12:15:00'; // Mendoza: 15 minutos despues de NOW.
const OWNER = 'contexto-ficticio-uno';
const CLAVE = 'confirmacion-local-01';

/** Base en memoria con transacciones serializadas, rollback y UNIQUE. */
function memoria() {
  let rows = new Map<string, CheckoutWgIntento>();
  let cola: Promise<unknown> = Promise.resolve();
  const estado = { fallarGuardado: 0 };
  const transaction = (work: (m: unknown) => Promise<unknown>) => {
    const run = async () => {
      const copia = structuredClone(rows);
      const buscar = (where: object) =>
        structuredClone(
          [...copia.values()].find((r) =>
            Object.entries(where).every(([k, v]) => r[k] === v),
          ) ?? null,
        );
      const result = await work({
        query: () => Promise.resolve([{ ahora: String(Date.now()) }]),
        findOneBy: (_: unknown, where: object) =>
          Promise.resolve(buscar(where)),
        findOne: (_: unknown, o: { where: object }) =>
          Promise.resolve(buscar(o.where)),
        findOneOrFail: (_: unknown, o: { where: object }) =>
          Promise.resolve(buscar(o.where)),
        create: (_: unknown, data: object) => structuredClone(data),
        save: (_: unknown, data: CheckoutWgIntento) => {
          if (estado.fallarGuardado && --estado.fallarGuardado === 0)
            return Promise.reject(Error('back caido'));
          for (const r of copia.values())
            if (
              r.id !== data.id &&
              (r.clave_hash === data.clave_hash ||
                r.external_id === data.external_id)
            )
              return Promise.reject(
                Object.assign(Error('dup'), { code: 'ER_DUP_ENTRY' }),
              );
          // La columna JSON no conserva el orden de las claves.
          copia.set(data.id, JSON.parse(JSON.stringify(data)));
          return Promise.resolve(data);
        },
      });
      rows = copia;
      return result;
    };
    const next = cola.then(run, run);
    cola = next.catch(() => undefined);
    return next;
  };
  return { back: { transaction }, estado, rows: () => [...rows.values()] };
}

function armar() {
  const precio = { valor: '100.0000' };
  const catalogo = {
    esWg: () => true,
    leer: () =>
      Promise.resolve([
        {
          grupo: 'REPUESTOS',
          variantes: [
            {
              id: 'SKU-1',
              idPadre: null,
              disponibilidadConfirmada: true,
              comercialWg: {
                descripcion: 'Producto. Peso neto: 1 kg',
                visible: true,
                esPadre: false,
                discontinuado: false,
                disponibleWeb: 20,
                precios: {
                  MINORISTA: {
                    precio: precio.valor,
                    moneda: 'PES',
                    fiscal: { alicuota: { estado: 'valido', valor: '21.00' } },
                  },
                },
              },
            },
          ],
        },
      ]),
  };
  const mapas = {
    getVerifiedDistanceToDestination: () =>
      Promise.resolve({
        destinationResolved: 'Calle 100, Mendoza',
        raw: { distance: { value: 10500 } },
      }),
  };
  const envio = {
    cotizarEnvio: () =>
      Promise.resolve({ moneda: 'PES', costoTotalExacto: '1500.00' }),
  };
  const cupones = {
    validarUsoCupon: () => Promise.resolve(),
    resolverPorcentajePorModalidad: () =>
      Promise.resolve({ porcentajeAplicado: 10, categoriaAplicable: null }),
  };
  const nuevasCotizaciones = () =>
    new CheckoutWgV3Service(
      catalogo as never,
      {} as never,
      mapas as never,
      envio as never,
      cupones as never,
      {} as never,
    );
  const db = memoria();
  const cotizaciones = nuevasCotizaciones();
  const intentos = new CheckoutWgIntentoService(db.back as never);
  const wg = new ReservaWgSimulada(VENCE);
  const servicio = new CheckoutWgReservaService(cotizaciones, intentos, wg);
  const solicitud = (
    cantidad = 2,
  ): SolicitudIntentoPresupuestoWg['solicitud'] => ({
    version: 1,
    productos: [{ sku: 'SKU-1', cantidad }],
    medio: 'online',
    factura: 'A',
    documento: { tipo: 'CUIT', numero: '20-12345678-9' },
    codigoCupon: 'prueba',
    entrega: {
      modo: 'shipping',
      revision: 1,
      pin: { latitud: '-32.9', longitud: '-68.8' },
      direccion: {
        calle: 'Calle',
        numero: '100',
        sinNumero: false,
        localidad: 'Mendoza',
        departamento: 'Capital',
        provincia: 'Mendoza',
        pais: 'AR',
        codigoPostal: '5500',
      },
    },
  });
  const presupuestar = async (owner = OWNER, compra = solicitud()) => {
    const cotizacion = await cotizaciones.quote(compra, owner);
    const body: SolicitudIntentoPresupuestoWg = {
      version: 2,
      cotizacionId: cotizacion.cotizacionId,
      solicitud: compra,
      cliente: { razonSocial: 'Cliente ficticio', condicionIva: 'RI' },
    };
    return { cotizacion, body };
  };
  return {
    db,
    cotizaciones,
    nuevasCotizaciones,
    intentos,
    wg,
    servicio,
    precio,
    solicitud,
    presupuestar,
  };
}

describe('presupuesto V3 -> intento -> reserva WG simulada', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it('persiste el presupuesto exacto y envia ese mismo ALTA', async () => {
    const e = armar();
    const { cotizacion, body } = await e.presupuestar();
    const r = await e.servicio.confirmar(OWNER, CLAVE, body);
    expect(r).toMatchObject({
      estado: 'RESERVADO',
      reserva: { confirmada: true, venceEn: '2026-12-14T15:15:00.000Z' },
      compraHabilitada: false,
      puedeCobrar: false,
    });
    const [row] = e.db.rows();
    // 2 x 121,00 - 10 % = 217,80 + 1.500,00 de envio.
    expect(row.total_centavos).toBe('171780');
    expect(row.cotizacion).toMatchObject({ presupuesto: cotizacion });
    expect(e.wg.altas).toEqual([
      {
        origen: 'tienda',
        externalId: 'test-' + cotizacion.cotizacionId.replaceAll('-', ''),
        fecha: '2026-12-14 12:00:00',
        factura: 'A',
        cliente: {
          cuit: '20123456789',
          razonSocial: 'Cliente ficticio',
          condicionIva: 'RI',
        },
        items: [{ item: 'SKU-1', cantidad: 2, precio: '121.00', ajuste: -10 }],
        descuento: { porcentaje: 0, cupon: 'PRUEBA' },
        envio: {
          modo: 'envio',
          direccion: 'Calle 100, Mendoza, Capital, Mendoza, CP 5500',
          transporte: null,
          costo: '1500.00',
        },
        pago: { medio: 'NAVE', estado: 'pendiente', importe: '1717.80' },
        reservar: true,
        notas: '',
        vendedor: 'WEB',
      },
    ]);
    expect(
      JSON.parse(
        JSON.stringify((row.cotizacion as PresupuestoCongeladoWg).alta),
      ),
    ).toStrictEqual(JSON.parse(JSON.stringify(e.wg.altas[0])));
    expect(Object.values(e.wg.altas[0].cliente)).not.toContain(undefined);
    expect(JSON.stringify(r)).not.toMatch(/20123456789|Cliente|token|hash/);
  });

  it('doble clic: un intento y un ALTA; el replay sobrevive a reinicio y vencimiento', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const rs = await Promise.all(
      Array.from({ length: 5 }, () => e.servicio.confirmar(OWNER, CLAVE, body)),
    );
    expect(new Set(rs.map((r) => r.intentoId)).size).toBe(1);
    expect(e.wg.altas).toHaveLength(1);
    jest.setSystemTime(NOW + 60_000);
    e.precio.valor = '999.0000';
    const reiniciado = new CheckoutWgReservaService(
      e.nuevasCotizaciones(),
      e.intentos,
      e.wg,
    );
    expect(await reiniciado.confirmar(OWNER, CLAVE, body)).toMatchObject({
      intentoId: rs[0].intentoId,
      estado: 'RESERVADO',
      totalCentavos: '171780',
    });
    expect(e.wg.altas).toHaveLength(1);
  });

  it('un presupuesto no se reserva dos veces con claves distintas', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const rs = await Promise.allSettled(
      ['a', 'b'].map((x) => e.servicio.confirmar(OWNER, CLAVE + x, body)),
    );
    const rechazado = rs.find((r) => r.status === 'rejected');
    expect(rechazado?.reason).toMatchObject({
      response: {
        code: 'COTIZACION_YA_UTILIZADA',
        intentoId: e.db.rows()[0].id,
      },
    });
    expect(e.wg.altas).toHaveLength(1);
  });

  it('misma clave con otro presupuesto o cliente es conflicto', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    await e.servicio.confirmar(OWNER, CLAVE, body);
    const otro = await e.presupuestar();
    for (const b of [
      otro.body,
      { ...body, cliente: { razonSocial: 'Otro cliente' } },
    ])
      await expect(e.servicio.confirmar(OWNER, CLAVE, b)).rejects.toMatchObject(
        { status: 409 },
      );
    expect(e.wg.altas).toHaveLength(1);
  });

  it('otro titular no usa el presupuesto ni ve o concilia el intento', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const ajeno = 'contexto-ficticio-dos';
    await expect(
      e.servicio.confirmar(ajeno, CLAVE, body),
    ).rejects.toMatchObject({ status: 404 });
    const { intentoId } = await e.servicio.confirmar(OWNER, CLAVE, body);
    for (const op of [
      () => e.servicio.consultar(ajeno, intentoId),
      () => e.servicio.conciliar(ajeno, intentoId),
      () => e.intentos.iniciarPreparacionPago(intentoId, ajeno),
    ])
      await expect(op()).rejects.toMatchObject({ status: 404 });
  });

  it('rechaza presupuesto vencido, con precio cambiado o carrito modificado', async () => {
    const e = armar();
    const vencido = await e.presupuestar();
    jest.setSystemTime(NOW + 30_000);
    await expect(
      e.servicio.confirmar(OWNER, CLAVE, vencido.body),
    ).rejects.toMatchObject({ response: { code: 'COTIZACION_VENCIDA' } });

    const precio = await e.presupuestar();
    e.precio.valor = '101.0000';
    await expect(
      e.servicio.confirmar(OWNER, CLAVE, precio.body),
    ).rejects.toMatchObject({
      response: {
        code: 'COTIZACION_MODIFICADA',
        diferencias: expect.arrayContaining(['TOTAL']),
      },
    });

    const carrito = await e.presupuestar();
    await expect(
      e.servicio.confirmar(OWNER, CLAVE, {
        ...carrito.body,
        solicitud: e.solicitud(3),
      }),
    ).rejects.toMatchObject({
      response: { diferencias: expect.arrayContaining(['SOLICITUD']) },
    });
    expect(e.db.rows()).toHaveLength(0);
    expect(e.wg.altas).toHaveLength(0);
  });

  it('el reloj de la base tambien vence el presupuesto', async () => {
    const e = armar();
    const { cotizacion, body } = await e.presupuestar();
    jest.setSystemTime(NOW + 30_000);
    await expect(
      e.intentos.crearDesdePresupuesto(OWNER, CLAVE, body, cotizacion),
    ).rejects.toMatchObject({ response: { code: 'COTIZACION_VENCIDA' } });
  });

  it('no persiste renglones que no reproducen el total', async () => {
    const e = armar();
    const { cotizacion, body } = await e.presupuestar();
    cotizacion.contratoWg.items[0].precio = '1.00';
    await expect(
      e.intentos.crearDesdePresupuesto(OWNER, CLAVE, body, cotizacion),
    ).rejects.toMatchObject({
      response: { code: 'PRESUPUESTO_NO_RESERVABLE' },
    });
    expect(e.db.rows()).toHaveLength(0);
  });

  it('no admite importes del navegador, cliente sin nombre ni documento invalido', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    for (const b of [
      { ...body, totalCentavos: '1' },
      { ...body, solicitud: { ...body.solicitud, envio: 0 } },
      { ...body, cliente: {} },
      {
        ...body,
        solicitud: {
          ...body.solicitud,
          documento: { tipo: 'CUIT' as const, numero: '123' },
        },
      },
    ])
      await expect(e.servicio.confirmar(OWNER, CLAVE, b)).rejects.toMatchObject(
        { status: 400 },
      );
    expect(e.wg.altas).toHaveLength(0);
  });

  it('timeout: queda incierto, no repite el ALTA y se resuelve consultando', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    e.wg.alAlta = () => Promise.reject(Error('timeout'));
    const r = await e.servicio.confirmar(OWNER, CLAVE, body);
    expect(r.estado).toBe('RESERVA_INCIERTA');
    await e.servicio.confirmar(OWNER, CLAVE, body);
    expect(e.wg.altas).toHaveLength(1);
    const pago = () => e.intentos.iniciarPreparacionPago(r.intentoId, OWNER);
    expect((await pago()).adquirido).toBe(false);
    e.wg.alConsultar = () => ({ status: 404 });
    expect((await e.servicio.conciliar(OWNER, r.intentoId)).estado).toBe(
      'RESERVA_INCIERTA',
    );
    e.wg.alConsultar = (id) => reservado(id, VENCE);
    expect((await e.servicio.conciliar(OWNER, r.intentoId)).estado).toBe(
      'RESERVADO',
    );
    expect(e.wg.consultas).toHaveLength(2);
    expect(e.wg.altas).toHaveLength(1);
    expect((await pago()).adquirido).toBe(true);
  });

  it('si back falla despues del ALTA, se recupera consultando sin otra reserva', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    e.db.estado.fallarGuardado = 3; // crear, reclamar y registrar.
    await expect(e.servicio.confirmar(OWNER, CLAVE, body)).rejects.toThrow(
      'back caido',
    );
    const [row] = e.db.rows();
    expect(row.estado).toBe('RESERVANDO');
    jest.setSystemTime(NOW + 30_001);
    await e.servicio.consultar(OWNER, row.id);
    expect((await e.servicio.conciliar(OWNER, row.id)).estado).toBe(
      'RESERVADO',
    );
    expect(e.wg.altas).toHaveLength(1);
  });

  it.each([
    ['recibido', { estado: 'recibido' }, 'RESERVA_INCIERTA'],
    ['facturado', { estado: 'facturado' }, 'REVISION'],
    ['sin reservaVence', { reservaVence: null }, 'REVISION'],
    ['vencida', { reservaVence: '2026-12-14 11:59:59' }, 'VENCIDO'],
    ['marcada vencida', { reservaVencida: true }, 'VENCIDO'],
    ['historico', { caminoViejo: true }, 'REVISION'],
  ])('%s no habilita preparar el pago', async (_, extra, estado) => {
    const e = armar();
    const { body } = await e.presupuestar();
    e.wg.alAlta = (id) => reservado(id, VENCE, extra);
    const r = await e.servicio.confirmar(OWNER, CLAVE, body);
    expect(r).toMatchObject({ estado, reserva: { confirmada: false } });
    expect(
      (await e.intentos.iniciarPreparacionPago(r.intentoId, OWNER)).adquirido,
    ).toBe(false);
  });

  it('sin stock es un rechazo definitivo', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    e.wg.alAlta = () => ({ status: 422, cuerpo: { detalle: { noHay: true } } });
    const r = await e.servicio.confirmar(OWNER, CLAVE, body);
    expect(r.estado).toBe('RESERVA_RECHAZADA');
  });

  it('la reserva vence para el pago en el instante de reservaVence', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const { intentoId } = await e.servicio.confirmar(OWNER, CLAVE, body);
    jest.setSystemTime(NOW + 15 * 60_000);
    expect(
      (await e.intentos.iniciarPreparacionPago(intentoId, OWNER)).adquirido,
    ).toBe(false);
    expect((await e.servicio.consultar(OWNER, intentoId)).estado).toBe(
      'VENCIDO',
    );
  });

  it('el modulo resuelve sus dependencias, sin rutas y con WG deshabilitado', async () => {
    const meta = (clave: string) =>
      Reflect.getMetadata(clave, CheckoutWgReservaModule) as never[];
    expect(meta('controllers')).toBeUndefined();
    const modulo = await Test.createTestingModule({
      providers: [
        ...meta('providers'),
        { provide: CheckoutWgV3Service, useValue: {} },
        { provide: getDataSourceToken('back'), useValue: {} },
      ],
    }).compile();
    expect(modulo.get(CheckoutWgReservaService)).toBeDefined();
    expect(modulo.get(ReservaWgPort).habilitado).toBe(false);
  });

  it('con el puerto por defecto no crea intentos ni llama a WG', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const servicio = new CheckoutWgReservaService(
      e.cotizaciones,
      e.intentos,
      new ReservaWgDeshabilitada(),
    );
    await expect(servicio.confirmar(OWNER, CLAVE, body)).rejects.toMatchObject({
      response: { code: 'COMPRA_WG_DESHABILITADA' },
    });
    expect(e.db.rows()).toHaveLength(0);
  });
});
