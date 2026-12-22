import { getDataSourceToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import { ReservaWgSimulada, reservado } from './ensayo/reserva-wg-simulada';
import { fuenteEnMemoria } from './ensayo/fuente-memoria';
import { CheckoutWgV3Service } from '../checkout-wg-v3/checkout-wg-v3.service';
import { CheckoutWgIntentoService } from './checkout-wg-intento.service';
import { CheckoutWgReservaService } from './checkout-wg-reserva.service';
import { verificarAltaWg } from './checkout-wg.presupuesto';
import type { AltaPedidoWg } from '../wg/wg-contracts';
import type {
  PresupuestoCongeladoWg,
  SolicitudIntentoPresupuestoWg,
} from './checkout-wg.types';
import { CheckoutWgReservaModule } from './checkout-wg-reserva.module';
import { ReservaWgDeshabilitada, ReservaWgPort } from './reserva-wg.port';
import { ConfigService } from '@nestjs/config';
import { CheckoutWgHttpService } from './checkout-wg-http.service';
import type { ArgumentsHost } from '@nestjs/common';
import { HttpErrorFilter } from '../../common/filters/http-exception.filter';

const NOW = Date.parse('2026-12-14T15:00:00Z');
const VENCE = '2026-12-14 12:15:00'; // Mendoza: 15 minutos despues de NOW.
const OWNER = 'contexto-ficticio-uno';
const CLAVE = 'confirmacion-local-01';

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
  const db = fuenteEnMemoria();
  const cotizaciones = nuevasCotizaciones();
  const intentos = new CheckoutWgIntentoService(db.back);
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
  const puente = (e: ReturnType<typeof armar>) =>
    new CheckoutWgHttpService(
      e.servicio,
      e.intentos,
      new ConfigService({
        APP_ENV: 'test',
        CHECKOUT_WG_HTTP_ACTIVO: 'true',
        ERP_SOLO_LECTURA: 'true',
      }),
    );

  it('el puente HTTP integra V3/V4/pedido y sus reenvios sin despachar pagos', async () => {
    const e = armar(),
      http = puente(e);
    const { body } = await e.presupuestar();
    await Promise.all(
      Array.from({ length: 8 }, () => http.confirmar(OWNER, CLAVE, body)),
    );
    const vista = await http.confirmar(OWNER, CLAVE, body);
    expect(vista).toMatchObject({
      estado: 'RESERVADO',
      pedidoId: 1,
      totalCentavos: '171780',
      puedeCobrar: false,
      compraHabilitada: false,
    });
    expect(e.db.rows()).toHaveLength(1);
    expect(e.db.pedidos()).toHaveLength(1);
    expect(e.wg.altas).toHaveLength(1);
    expect(e.db.pedidos()[0].external_id).toBe(vista.externalId);
    await expect(http.vista('ajeno', vista.intentoId)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('el puente HTTP concilia la reserva incierta con identidad estable antes de crear pedido', async () => {
    const e = armar(),
      http = puente(e);
    const { body } = await e.presupuestar();
    e.wg.alAlta = () => Promise.reject(Error('timeout'));
    const inicial = await http.confirmar(OWNER, CLAVE, body);
    expect(inicial).toMatchObject({
      estado: 'RESERVA_INCIERTA',
      pedidoId: null,
    });
    const final = await http.conciliar(OWNER, inicial.intentoId);
    expect(final).toMatchObject({
      externalId: inicial.externalId,
      pedidoId: 1,
    });
    expect(e.wg.altas).toHaveLength(1);
    expect(e.wg.consultas).toEqual([inicial.externalId]);
  });
  it('materializa una sola vez bajo concurrencia con el importe exacto y el mismo externalId', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const reserva = await e.servicio.confirmar(OWNER, CLAVE, body);
    const resultados = await Promise.all(
      Array.from({ length: 12 }, () =>
        e.intentos.materializarPedido(reserva.intentoId, OWNER),
      ),
    );
    expect(new Set(resultados.map((r) => r.pedidoId))).toEqual(new Set([1]));
    expect(e.db.pedidos()).toEqual([
      {
        id: 1,
        external_id: reserva.externalId,
        total_wg_centavos: '171780',
        consumidor_hash: OWNER,
      },
    ]);
    expect(e.wg.altas).toHaveLength(1);
  });

  it('revierte pedido y enlace juntos y el replay recupera sin otro ALTA', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const reserva = await e.servicio.confirmar(OWNER, CLAVE, body);
    e.db.estado.fallarGuardado = 1;
    await expect(
      e.intentos.materializarPedido(reserva.intentoId, OWNER),
    ).rejects.toThrow('back caido');
    expect(e.db.pedidos()).toHaveLength(0);
    expect(e.db.rows()[0].pedido_id).toBeUndefined();
    await e.servicio.confirmar(OWNER, CLAVE, body);
    expect(
      (await e.intentos.materializarPedido(reserva.intentoId, OWNER)).pedidoId,
    ).toBe(1);
    expect(e.wg.altas).toHaveLength(1);
  });

  it('no materializa reservas vencidas ni permite materializar a otro propietario', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const reserva = await e.servicio.confirmar(OWNER, CLAVE, body);
    await expect(
      e.intentos.materializarPedido(reserva.intentoId, 'otro'),
    ).rejects.toMatchObject({ status: 404 });
    jest.setSystemTime(NOW + 16 * 60_000);
    expect(
      (await e.intentos.materializarPedido(reserva.intentoId, OWNER)).pedidoId,
    ).toBeNull();
    expect(e.db.pedidos()).toHaveLength(0);
  });

  it('recupera ACK perdido despues de commit sin duplicar el pedido ni la reserva', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const reserva = await e.servicio.confirmar(OWNER, CLAVE, body);
    e.db.estado.perderAckDespuesCommit = 1;
    await expect(
      e.intentos.materializarPedido(reserva.intentoId, OWNER),
    ).rejects.toThrow('ACK de commit perdido');
    expect(e.db.pedidos()).toHaveLength(1);
    const replay = await e.intentos.materializarPedido(
      reserva.intentoId,
      OWNER,
    );
    expect(replay.pedidoId).toBe(1);
    expect(e.db.pedidos()).toHaveLength(1);
    expect(e.wg.altas).toHaveLength(1);
  });

  it('una reserva incierta no crea pedido; la consulta confirmada lo materializa sin otro ALTA', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    e.wg.alAlta = () => Promise.reject(Error('timeout'));
    const reserva = await e.servicio.confirmar(OWNER, CLAVE, body);
    expect(
      (await e.intentos.materializarPedido(reserva.intentoId, OWNER)).pedidoId,
    ).toBeNull();
    await e.servicio.conciliar(OWNER, reserva.intentoId);
    expect(
      (await e.intentos.materializarPedido(reserva.intentoId, OWNER)).pedidoId,
    ).toBe(1);
    expect(e.wg.altas).toHaveLength(1);
  });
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
        details: { intentoId: e.db.rows()[0].id },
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

  it('si el puerto no autoriza, el intento queda cotizado y no se envia nada', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    e.wg.autorizar = () => Promise.reject(Error('no autorizado'));
    await expect(e.servicio.confirmar(OWNER, CLAVE, body)).rejects.toThrow(
      'no autorizado',
    );
    expect(e.db.rows().map((r) => r.estado)).toEqual(['COTIZADO']);
    expect(e.wg.altas).toHaveLength(0);
  });

  it.each([
    ['precio', (a: AltaPedidoWg) => (a.items[0].precio = '120.00')],
    ['descuento', (a: AltaPedidoWg) => (a.items[0].ajuste = -11)],
    ['envio', (a: AltaPedidoWg) => (a.envio.costo = '0.00')],
    ['total', (a: AltaPedidoWg) => (a.pago.importe = '1717.81')],
    [
      'externalId',
      (a: AltaPedidoWg) => (a.externalId = 'test-' + '0'.repeat(32)),
    ],
    ['ENV en items', (a: AltaPedidoWg) => (a.items[0].item = 'ENV-20K')],
  ])('el contrato detecta %s alterado', async (_, alterar) => {
    const e = armar();
    const { cotizacion, body } = await e.presupuestar();
    const { alta } = (
      await e.intentos.crearDesdePresupuesto(OWNER, CLAVE, body, cotizacion)
    ).cotizacion as PresupuestoCongeladoWg;
    expect(verificarAltaWg(alta, cotizacion).total).toBe('1717.80');
    alterar(alta);
    expect(() => verificarAltaWg(alta, cotizacion)).toThrow(
      'El ALTA no coincide',
    );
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

type CuerpoHttp = { code?: string; details?: unknown; [k: string]: unknown };

describe('V4: COTIZACION_YA_UTILIZADA conserva el intentoId para recuperar', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  /** Cuerpo HTTP real: el filtro global descarta todo lo que no viaje en details. */
  const http = (error: unknown) => {
    const json = jest.fn<void, [CuerpoHttp]>();
    const status = jest.fn<{ json: typeof json }, [number]>(() => ({ json }));
    new HttpErrorFilter().catch(error, {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ url: '/checkout-wg/v1/intentos' }),
      }),
    } as unknown as ArgumentsHost);
    return { status: status.mock.calls[0][0], body: json.mock.calls[0][0] };
  };
  const rechazo = async (p: Promise<unknown>): Promise<unknown> => {
    try {
      await p;
    } catch (error: unknown) {
      return error;
    }
    throw new Error('se esperaba un rechazo');
  };

  it('llega al navegador en details.intentoId a traves del filtro global', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const { intentoId } = await e.servicio.confirmar(OWNER, CLAVE, body);
    const error = await rechazo(
      e.servicio.confirmar(OWNER, CLAVE + '-otra', body),
    );
    const r = http(error);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({
      code: 'COTIZACION_YA_UTILIZADA',
      retryable: false,
      details: { intentoId },
    });
    expect(e.wg.altas).toHaveLength(1);
  });

  it('con la cotizacion vencida responde YA_UTILIZADA (no VENCIDA) y no recotiza', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const { intentoId } = await e.servicio.confirmar(OWNER, CLAVE, body);
    jest.setSystemTime(NOW + 60_000); // cotizacion vencida, reserva vigente
    const lectura = jest.spyOn(e.cotizaciones, 'exigirVigente');
    await expect(
      e.servicio.confirmar(OWNER, CLAVE + '-otra', body),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'COTIZACION_YA_UTILIZADA', details: { intentoId } },
    });
    expect(lectura).not.toHaveBeenCalled();
    expect(e.wg.altas).toHaveLength(1);
    expect(e.db.rows()).toHaveLength(1);
  });

  it('tras reiniciar el proceso (cotizaciones en memoria perdidas) no responde 404', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const { intentoId } = await e.servicio.confirmar(OWNER, CLAVE, body);
    const reiniciado = new CheckoutWgReservaService(
      e.nuevasCotizaciones(),
      e.intentos,
      e.wg,
    );
    await expect(
      reiniciado.confirmar(OWNER, CLAVE + '-otra', body),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'COTIZACION_YA_UTILIZADA', details: { intentoId } },
    });
    // La recuperacion por intentoId sigue disponible y no reenvia el ALTA.
    expect(await reiniciado.consultar(OWNER, intentoId)).toMatchObject({
      intentoId,
      estado: 'RESERVADO',
    });
    expect(e.wg.altas).toHaveLength(1);
  });

  it('otro titular no obtiene ni infiere el intentoId ajeno', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const { intentoId } = await e.servicio.confirmar(OWNER, CLAVE, body);
    const error = await rechazo(
      e.servicio.confirmar('contexto-ficticio-dos', CLAVE + '-otra', body),
    );
    const r = http(error);
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toContain(intentoId);
    expect(r.body.code).not.toBe('COTIZACION_YA_UTILIZADA');
    // Tambien en la carrera interna (UNIQUE de externalId) se omite el id.
    const { cotizacion } = await e.presupuestar();
    const libre = { ...body, cotizacionId: cotizacion.cotizacionId };
    await e.intentos.crearDesdePresupuesto(
      OWNER,
      CLAVE + '-x',
      libre,
      cotizacion,
    );
    const ajeno = await rechazo(
      e.intentos.crearDesdePresupuesto(
        'contexto-ficticio-dos',
        CLAVE + '-y',
        libre,
        cotizacion,
      ),
    );
    expect(ajeno).toMatchObject({
      response: { code: 'COTIZACION_YA_UTILIZADA' },
    });
    expect((ajeno as { response: object }).response).not.toHaveProperty(
      'details',
    );
  });

  it('el replay con la misma clave sigue devolviendo la vista, no un error', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const primera = await e.servicio.confirmar(OWNER, CLAVE, body);
    jest.setSystemTime(NOW + 60_000);
    expect(await e.servicio.confirmar(OWNER, CLAVE, body)).toMatchObject({
      intentoId: primera.intentoId,
      estado: 'RESERVADO',
    });
  });
});

describe('V4: conflictos con codigos estables, sin depender del texto', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it('misma clave con otro contenido -> CLAVE_INTENTO_REUTILIZADA', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    await e.servicio.confirmar(OWNER, CLAVE, body);
    const otro = await e.presupuestar();
    await expect(
      e.servicio.confirmar(OWNER, CLAVE, otro.body),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'CLAVE_INTENTO_REUTILIZADA', retryable: false },
    });
  });

  it('resultado distinto para la misma operacion -> TRANSICION_NO_PERMITIDA', async () => {
    const e = armar();
    const { cotizacion, body } = await e.presupuestar();
    const intento = await e.intentos.crearDesdePresupuesto(
      OWNER,
      CLAVE,
      body,
      cotizacion,
    );
    const op = await e.intentos.iniciarReserva(intento.id, OWNER);
    await e.intentos.registrarReserva(intento.id, OWNER, op.token!, {});
    await expect(
      e.intentos.registrarReserva(intento.id, OWNER, op.token!, {
        status: 500,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'TRANSICION_NO_PERMITIDA' },
    });
  });

  it('intento inexistente o ajeno -> INTENTO_NO_DISPONIBLE; clave invalida -> CLAVE_INTENTO_INVALIDA', async () => {
    const e = armar();
    await expect(
      e.servicio.consultar(OWNER, '00000000-0000-0000-0000-000000000000'),
    ).rejects.toMatchObject({
      status: 404,
      response: { code: 'INTENTO_NO_DISPONIBLE' },
    });
    const { body } = await e.presupuestar();
    await expect(
      e.servicio.confirmar(OWNER, 'corta', body),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'CLAVE_INTENTO_INVALIDA' },
    });
  });

  it('externalId preparado ajeno -> EXTERNAL_ID_PREPARADO_NO_COINCIDE', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    await e.servicio.confirmar(OWNER, CLAVE, body);
    await expect(
      e.servicio.confirmarPreparado(
        OWNER,
        CLAVE,
        body,
        'test-' + 'f'.repeat(32),
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'EXTERNAL_ID_PREPARADO_NO_COINCIDE' },
    });
    await expect(
      e.servicio.confirmarPreparado(OWNER, CLAVE, body, 'prod-1'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'EXTERNAL_ID_PREPARADO_INVALIDO' },
    });
  });

  it('recorrido cerrado -> RECORRIDO_WG_CERRADO (503) sin tocar WG', async () => {
    const e = armar();
    const { body } = await e.presupuestar();
    const cerrado = new CheckoutWgHttpService(
      e.servicio,
      e.intentos,
      new ConfigService({ APP_ENV: 'production' }),
    );
    await expect(cerrado.confirmar(OWNER, CLAVE, body)).rejects.toMatchObject({
      status: 503,
      response: { code: 'RECORRIDO_WG_CERRADO' },
    });
    expect(e.wg.altas).toHaveLength(0);
  });
});

describe('V4: limite de laboratorio de una reserva real', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  const AUT = { autorizacion: 'lab-20261222-01' };
  const conLimite = (e: ReturnType<typeof armar>, limite = AUT) => {
    const intentos = new CheckoutWgIntentoService(e.db.back, limite);
    return {
      intentos,
      servicio: new CheckoutWgReservaService(e.cotizaciones, intentos, e.wg),
    };
  };

  it('deshabilitado por defecto: no consulta ni escribe el cupo', async () => {
    const e = armar();
    for (const clave of [CLAVE + '-a', CLAVE + '-b'])
      await e.servicio.confirmar(OWNER, clave, (await e.presupuestar()).body);
    expect(e.wg.altas).toHaveLength(2);
    expect(e.db.cupos()).toEqual([]);
  });

  it('la primera reserva ocupa el cupo; otra distinta se bloquea sin tocar WG', async () => {
    const e = armar();
    const lab = conLimite(e);
    const primera = await lab.servicio.confirmar(
      OWNER,
      CLAVE,
      (await e.presupuestar()).body,
    );
    expect(primera).toMatchObject({ estado: 'RESERVADO', puedeCobrar: false });
    expect(e.db.cupos()).toEqual([
      {
        autorizacion: AUT.autorizacion,
        intento_id: primera.intentoId,
        external_id: primera.externalId,
      },
    ]);
    const autorizar = jest.spyOn(e.wg, 'autorizar');
    await expect(
      lab.servicio.confirmar(
        OWNER,
        CLAVE + '-2',
        (await e.presupuestar()).body,
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'RESERVA_LAB_LIMITE_ALCANZADO' },
    });
    expect(autorizar).not.toHaveBeenCalled();
    expect(e.wg.altas).toHaveLength(1);
    const bloqueado = e.db.rows().find((r) => r.id !== primera.intentoId);
    expect(bloqueado?.estado).toBe('COTIZADO');
    expect(bloqueado?.reserva).toBeNull();
  });

  it('conserva idempotencia, consulta y conciliacion del intento autorizado', async () => {
    const e = armar();
    const lab = conLimite(e);
    const { body } = await e.presupuestar();
    e.wg.alAlta = () => Promise.reject(Error('timeout'));
    const incierta = await lab.servicio.confirmar(OWNER, CLAVE, body);
    expect(incierta.estado).toBe('RESERVA_INCIERTA');
    // Replay: misma clave, mismo intento, sin otro ALTA.
    expect((await lab.servicio.confirmar(OWNER, CLAVE, body)).intentoId).toBe(
      incierta.intentoId,
    );
    expect(
      (await lab.servicio.consultar(OWNER, incierta.intentoId)).estado,
    ).toBe('RESERVA_INCIERTA');
    // Clave perdida: el 409 trae el intento para recuperarlo.
    await expect(
      lab.servicio.confirmar(OWNER, CLAVE + '-perdida', body),
    ).rejects.toMatchObject({
      response: {
        code: 'COTIZACION_YA_UTILIZADA',
        details: { intentoId: incierta.intentoId },
      },
    });
    const conciliada = await lab.servicio.conciliar(OWNER, incierta.intentoId);
    expect(conciliada.estado).toBe('RESERVADO');
    expect(e.wg.altas).toHaveLength(1);
    expect(e.wg.consultas).toEqual([incierta.externalId]);
    expect(e.db.cupos()).toHaveLength(1);
  });

  it('resiste reinicios: servicios nuevos sobre la misma base siguen bloqueados', async () => {
    const e = armar();
    await conLimite(e).servicio.confirmar(
      OWNER,
      CLAVE,
      (await e.presupuestar()).body,
    );
    const reiniciado = conLimite(e);
    await expect(
      reiniciado.servicio.confirmar(
        OWNER,
        CLAVE + '-2',
        (await e.presupuestar()).body,
      ),
    ).rejects.toMatchObject({
      response: { code: 'RESERVA_LAB_LIMITE_ALCANZADO' },
    });
    expect(e.wg.altas).toHaveLength(1);
  });

  it('bajo concurrencia con presupuestos distintos sale un solo ALTA', async () => {
    const e = armar();
    const a = conLimite(e),
      b = conLimite(e);
    const bodies = await Promise.all(
      Array.from({ length: 6 }, () => e.presupuestar()),
    );
    const rs = await Promise.allSettled(
      bodies.map(({ body }, i) =>
        (i % 2 ? a : b).servicio.confirmar(OWNER, `${CLAVE}-${i}`, body),
      ),
    );
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of rs.filter((r) => r.status === 'rejected'))
      expect(r.reason).toMatchObject({
        response: { code: 'RESERVA_LAB_LIMITE_ALCANZADO' },
      });
    expect(e.wg.altas).toHaveLength(1);
    expect(e.db.cupos()).toHaveLength(1);
  });

  it('falla cerrado si no puede comprobar el cupo: sin ALTA y el intento sigue COTIZADO', async () => {
    const e = armar();
    const lab = conLimite(e);
    e.db.estado.sinTablaLab = true;
    await expect(
      lab.servicio.confirmar(OWNER, CLAVE, (await e.presupuestar()).body),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'RESERVA_LAB_NO_VERIFICABLE' },
    });
    expect(e.wg.altas).toHaveLength(0);
    expect(e.db.rows()[0].estado).toBe('COTIZADO');
  });

  it('una autorizacion nueva (acto explicito) habilita exactamente una mas', async () => {
    const e = armar();
    await conLimite(e).servicio.confirmar(
      OWNER,
      CLAVE,
      (await e.presupuestar()).body,
    );
    const nueva = conLimite(e, { autorizacion: 'lab-20261222-02' });
    await nueva.servicio.confirmar(
      OWNER,
      CLAVE + '-2',
      (await e.presupuestar()).body,
    );
    expect(e.wg.altas).toHaveLength(2);
    expect(e.db.cupos().map((c) => c.autorizacion)).toEqual([
      'lab-20261222-01',
      'lab-20261222-02',
    ]);
  });
});
