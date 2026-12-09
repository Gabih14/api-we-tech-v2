import { disposableMysql } from '../../../test/support/disposable-mysql';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import type { PedidoParaERP } from '../contracts/pedido-erp';
import { Pedido } from '../../pedido/entities/pedido.entity';
import { PedidoItem } from '../../pedido/entities/pedido-item.entity';
import { WgApiClient } from '../wg/wg-api.client';
import { WgErpAdapter } from '../wg/wg-erp.adapter';
import { ErpOutbox, type EventoPagoWg } from './erp-outbox.entity';
import { ErpOutboxService } from './erp-outbox.service';
import { ErpOutboxWorker } from './erp-outbox.worker';
import { ErpDataSource } from '../erp-data-source';
import { EntitySchema } from 'typeorm';
import { randomUUID } from 'node:crypto';

const mariadbBin = process.env.ERP_OUTBOX_MARIADB_BIN;
const mysqlBin = process.env.ERP_OUTBOX_MYSQL_BIN;
const integration = mysqlBin || mariadbBin ? describe : describe.skip;

integration('Outbox WG con base descartable y HTTP aislados', () => {
  let db: DataSource;
  let outbox: ErpOutboxService;
  let wg: WgErpAdapter;
  let worker: ErpOutboxWorker;
  let pausa: boolean;
  let isolated: Awaited<ReturnType<typeof disposableMysql>>;
  let columnsBefore: any[];
  let columnsAfter: any[];
  let indexesBefore: any[];
  let indexesAfter: any[];
  const originalEnv = { ...process.env };
  let peticiones: Array<{ metodo?: string; ruta?: string; cuerpo?: any }>;
  let responder: (req: IncomingMessage, res: ServerResponse) => void;
  const http = createServer((req, res) => responder(req, res));

  function respuesta(res: ServerResponse, status: number, body: unknown) {
    res
      .writeHead(status, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(body));
  }

  const externalId = 'test-outbox-01';
  function pedido(medio: 'online' | 'transfer' = 'online'): PedidoParaERP {
    return {
      externalId,
      fecha: new Date('2026-12-01T12:00:00Z'),
      factura: null,
      ivaPorcentaje: 0,
      totalCentavos: 10000,
      cliente: { documento: { tipo: 'CUIT', numero: '20123456786' } },
      productos: [{ sku: 'TEST', cantidad: 1, subtotalCentavos: 10000 }],
      envio: { modo: 'pickup' },
      pago: { medio },
    };
  }
  const evento: EventoPagoWg = {
    medio: 'NAVE',
    referencia: 'test-nave-1',
    operacion: 'test-op-1',
    importeCentavos: 10000,
    tarjeta: 'credito',
    identidadVerificada: true,
  };
  const reservado = {
    pedido: { id: 11, origen: 'tienda', externalId },
    estado: 'reservado',
  };
  const pagado = {
    ...reservado,
    estado: 'facturado',
    saldo: '0.00',
    factura: { total: '100.00', tipo: 'FX', comprobante: 'X 00001 00000011' },
    cobro: { numero: '17' },
  };
  const crearWorker = () =>
    new ErpOutboxWorker(outbox, wg, {
      get: (nombre: string) =>
        nombre === 'WG_DESPACHO_ACTIVO' ? 'true' : String(pausa),
    } as ConfigService);

  beforeAll(async () => {
    isolated = await disposableMysql(
      mysqlBin ?? mariadbBin!,
      mysqlBin ? 'mysql8' : 'mariadb',
    );
    const opciones = isolated.options;
    const esquema = await new DataSource({
      ...opciones,
      entities: [Pedido, PedidoItem],
      synchronize: true,
    }).initialize();
    try {
      await esquema.query(
        'ALTER TABLE pedido MODIFY total DECIMAL(10,2) NOT NULL',
      );
      await esquema.query(
        readFileSync(
          resolve('migrations/20261207_create_erp_outbox.sql'),
          'utf8',
        ),
      );
      columnsBefore = await esquema.query('SHOW COLUMNS FROM erp_outbox');
      indexesBefore = await esquema.query('SHOW INDEX FROM erp_outbox');
      await esquema.query(
        readFileSync(
          resolve('migrations/20261209_outbox_revision_pagos.sql'),
          'utf8',
        ),
      );
      columnsAfter = await esquema.query('SHOW COLUMNS FROM erp_outbox');
      indexesAfter = await esquema.query('SHOW INDEX FROM erp_outbox');
    } finally {
      await esquema.destroy();
    }
    db = await new DataSource({
      ...opciones,
      entities: [Pedido, PedidoItem, ErpOutbox],
      synchronize: false,
    }).initialize();
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    wg = new WgErpAdapter(
      new WgApiClient(
        new ConfigService({
          WG_API_URL: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
          WG_API_TOKEN: 'token-falso-outbox',
        }),
      ),
    );
    outbox = new ErpOutboxService(db);
  }, 60000);

  afterAll(async () => {
    if (http.listening) {
      http.closeAllConnections();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    }
    if (db?.isInitialized) await db.destroy();
    await isolated?.close();
  });

  beforeEach(async () => {
    process.env.TIENDA_MANTENIMIENTO = 'false';
    process.env.ERP_SOLO_LECTURA = 'false';
    process.env.WG_API_ACTIVA = 'false';
    for (const tabla of ['erp_outbox', 'pedido_item', 'pedido'])
      await db.query(`DELETE FROM ${tabla}`);
    pausa = false;
    peticiones = [];
    worker = crearWorker();
    http.removeAllListeners('request');
    http.on('request', (req, res) => {
      let contenido = '';
      req.setEncoding('utf8');
      req.on('data', (parte) => {
        contenido += parte;
      });
      req.on('end', () => {
        peticiones.push({
          metodo: req.method,
          ruta: req.url,
          cuerpo: contenido ? JSON.parse(contenido) : undefined,
        });
        responder(req, res);
      });
    });
    responder = (req, res) =>
      respuesta(res, 200, req.url?.endsWith('/cobro') ? pagado : reservado);
  });
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const filas = () =>
    db.getRepository(ErpOutbox).find({ order: { id: 'ASC' } });
  const habilitarReintento = () =>
    db.query(
      "UPDATE erp_outbox SET proximo_intento = NOW() WHERE estado = 'PENDIENTE'",
    );
  const estadoPedido = (id: number) =>
    db.getRepository(Pedido).findOneByOrFail({ id });

  it('revierte pedido e ítems cuando falla persistir el alta', async () => {
    await db.query(
      "CREATE TRIGGER falla_outbox BEFORE INSERT ON erp_outbox FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla aislada'",
    );
    try {
      await expect(outbox.crearPedido(pedido())).rejects.toThrow(
        'falla aislada',
      );
      expect(await db.getRepository(Pedido).count()).toBe(0);
      expect(await db.getRepository(PedidoItem).count()).toBe(0);
      expect(await filas()).toEqual([]);
    } finally {
      await db.query('DROP TRIGGER falla_outbox');
    }
  });

  it('deduplica altas y webhooks simultáneos y preserva orden, carga y conflicto', async () => {
    const [uno, dos] = await Promise.all([
      outbox.crearPedido(pedido()),
      outbox.crearPedido(pedido()),
    ]);
    expect(uno.id).toBe(dos.id);
    await expect(
      outbox.crearPedido({ ...pedido(), notas: 'contenido distinto' }),
    ).rejects.toThrow('otro contenido');
    const [primero, repetido] = await Promise.all([
      outbox.registrarPago(uno.id, evento),
      outbox.registrarPago(uno.id, evento),
    ]);
    expect(primero.id).toBe(repetido.id);
    expect(peticiones).toEqual([]);
    await Promise.all([worker.ejecutar(), crearWorker().ejecutar()]);
    expect(
      peticiones.filter((x) => x.metodo === 'POST').map((x) => x.ruta),
    ).toEqual([
      '/api/servicio/pedidos',
      `/api/servicio/pedidos/tienda/${externalId}/cobro`,
    ]);
    expect(peticiones.find((x) => x.ruta?.endsWith('/cobro'))!.cuerpo).toEqual({
      medio: 'NAVE',
      tarjeta: 'credito',
      importe: '100.00',
      operacion: 'test-op-1',
    });
    expect((await filas()).map((x) => x.estado)).toEqual([
      'COMPLETADA',
      'COMPLETADA',
    ]);
    expect((await estadoPedido(uno.id)).estado).toBe('APROBADO');
    const conflicto = await outbox.registrarPago(uno.id, {
      ...evento,
      importeCentavos: 777,
    });
    expect(conflicto.estado).toBe('REVISION');
    expect(conflicto.ultimo_motivo).toBe('pago_con_evidencia_conflictiva');
  });

  it('sólo entrega un lease a dos trabajadores y recupera un alta sin confirmación local', async () => {
    await outbox.crearPedido(pedido());
    const reclamos = await Promise.all([outbox.reclamar(), outbox.reclamar()]);
    expect(reclamos.filter(Boolean)).toHaveLength(1);
    const primera = reclamos.find(Boolean)!;
    if (primera.payload.tipo !== 'ALTA') throw new Error('Alta esperada');
    await wg.enviarAlta(primera.payload.cuerpo);
    // El backend cayó después de que WG recibió el POST.
    await db.query(
      'UPDATE erp_outbox SET vence_lease = DATE_SUB(NOW(), INTERVAL 1 SECOND)',
    );
    await worker.ejecutar();
    expect(peticiones.map((x) => x.metodo)).toEqual([
      'GET',
      'POST',
      'GET',
      'GET',
      'POST',
    ]);
    expect(peticiones[4].cuerpo).toEqual(peticiones[1].cuerpo);
    await outbox.finalizar(primera, { estado: 'REVISION', accion: 'ENVIAR' });
    expect((await filas())[0]).toMatchObject({
      intentos: 2,
      estado: 'COMPLETADA',
    });
  });

  it('retiene en revisión un segundo pago distinto una vez saldado el pedido', async () => {
    const p = await outbox.crearPedido(pedido());
    await outbox.registrarPago(p.id, evento);
    await outbox.registrarPago(p.id, {
      ...evento,
      referencia: 'test-nave-2',
      operacion: 'test-op-2',
    });
    await worker.ejecutar();
    expect(peticiones.filter((x) => x.ruta?.endsWith('/cobro'))).toHaveLength(
      1,
    );
    expect((await filas())[2]).toMatchObject({
      estado: 'REVISION',
      ultimo_motivo: 'pedido_local_ya_no_admite_despacho',
    });
  });

  it('retiene alta y transferencia durante la pausa y recupera un 503 temporal', async () => {
    pausa = true;
    const p = await outbox.crearPedido(pedido('transfer'));
    await outbox.registrarTransferencia(p.id, {
      referencia: 'test-transfer-1',
      operacion: 'test-transfer-op-1',
      importeCentavos: 10000,
    });
    await worker.ejecutar();
    expect(peticiones).toEqual([]);
    pausa = false;
    responder = (_req, res) => respuesta(res, 503, { sinBase: true });
    await worker.ejecutar();
    expect((await filas()).map((x) => x.intentos)).toEqual([1, 0]);
    expect((await estadoPedido(p.id)).estado).toBe('PENDIENTE');
    responder = (req, res) =>
      respuesta(res, 200, req.url?.endsWith('/cobro') ? pagado : reservado);
    await habilitarReintento();
    await worker.ejecutar();
    expect((await estadoPedido(p.id)).estado).toBe('APROBADO');
    expect(peticiones.filter((x) => x.metodo === 'POST')).toHaveLength(2);
  });

  it('si WG ya guardó el pago sólo consulta y conserva pendiente hasta tener evidencia', async () => {
    const p = await outbox.crearPedido(pedido());
    await outbox.registrarPago(p.id, evento);
    responder = (req, res) =>
      req.url?.endsWith('/cobro')
        ? respuesta(res, 404, { detalle: { pagoGuardado: true } })
        : respuesta(res, 200, reservado);
    await worker.ejecutar();
    await habilitarReintento();
    await worker.ejecutar();
    expect((await estadoPedido(p.id)).estado).toBe('PENDIENTE');
    expect((await filas())[1].accion).toBe('VERIFICAR_PAGO');
    responder = (_req, res) => respuesta(res, 200, pagado);
    await habilitarReintento();
    await worker.ejecutar();
    expect((await estadoPedido(p.id)).estado).toBe('PENDIENTE');
    expect((await filas())[1].estado).toBe('REVISION');
    expect(peticiones.filter((x) => x.ruta?.endsWith('/cobro'))).toHaveLength(
      1,
    );
  });

  it('reenvía un cobro ambiguo con la misma operación tras consultar la reserva', async () => {
    const p = await outbox.crearPedido(pedido());
    await outbox.registrarPago(p.id, evento);
    responder = (req, res) =>
      req.url?.endsWith('/cobro')
        ? req.socket.destroy()
        : respuesta(res, 200, reservado);
    await worker.ejecutar();
    expect((await filas())[1].accion).toBe('CONCILIAR');
    responder = (req, res) =>
      respuesta(res, 200, req.url?.endsWith('/cobro') ? pagado : reservado);
    await habilitarReintento();
    await worker.ejecutar();
    expect(peticiones.map((x) => x.metodo)).toEqual([
      'GET',
      'POST',
      'GET',
      'POST',
      'GET',
      'GET',
      'POST',
    ]);
    expect(peticiones[6].cuerpo).toEqual(peticiones[3].cuerpo);
    expect((await estadoPedido(p.id)).estado).toBe('APROBADO');
  });

  it.each([
    [401, {}, 'BLOQUEADA'],
    [403, {}, 'BLOQUEADA'],
    [423, {}, 'BLOQUEADA'],
    [409, { detalle: { campo: 'externalId' } }, 'REVISION'],
    [422, { detalle: { noHay: true } }, 'REVISION'],
    [429, {}, 'PENDIENTE'],
    [503, { ocupado: true }, 'PENDIENTE'],
    [404, { detalle: { sinPedidos: true } }, 'BLOQUEADA'],
  ])(
    'en HTTP %i conserva detalle y estado %j / %s',
    async (status, detalle, estado) => {
      await outbox.crearPedido(pedido());
      responder = (_req, res) => {
        res.setHeader('Retry-After', '120');
        respuesta(res, status, detalle);
      };
      await worker.ejecutar();
      const [op] = await filas();
      expect(op).toMatchObject({ estado, ultimo_http: status, detalle });
      if (estado === 'PENDIENTE')
        expect(op.proximo_intento.getTime() - Date.now()).toBeGreaterThan(
          110000,
        );
      await worker.ejecutar();
      expect(peticiones).toHaveLength(1);
    },
  );

  it('deja los pagos tardíos en revisión y nunca acepta un pago para un pedido NG', async () => {
    const p = await outbox.crearPedido(pedido('transfer'));
    await worker.ejecutar();
    const pago = {
      referencia: 'test-tarde',
      operacion: 'test-op-tarde',
      importeCentavos: 10000,
      fueraDeTermino: true,
    };
    await outbox.registrarTransferencia(p.id, pago);
    const otro = await db.manager.save(Pedido, {
      ...p,
      id: undefined,
      external_id: 'test-ng',
      erp_camino: 'NG',
      productos: [],
    });
    await expect(outbox.registrarTransferencia(otro.id, pago)).rejects.toThrow(
      'Pedido WG requerido',
    );
    await worker.ejecutar();
    expect(peticiones.filter((x) => x.metodo === 'POST')).toHaveLength(1);
    expect((await filas())[1]).toMatchObject({
      estado: 'REVISION',
      ultimo_motivo: 'pago_fuera_de_termino',
    });
    expect((await estadoPedido(p.id)).estado).toBe('PENDIENTE');
  });
  it('verifica columnas e ?ndices C y D1 sobre el esquema reci?n creado', async () => {
    expect(columnsAfter.map((c) => c.Field)).toEqual(
      columnsBefore.map((c) => c.Field),
    );
    for (const field of ['pedido_id', 'erp_camino']) {
      expect(columnsBefore.find((c) => c.Field === field).Null).toBe('NO');
      expect(columnsAfter.find((c) => c.Field === field).Null).toBe('YES');
    }
    const key = (list) =>
      list.map((i) => [
        i.Key_name,
        Number(i.Non_unique),
        Number(i.Seq_in_index),
        i.Column_name,
      ]);
    expect(key(indexesAfter)).toEqual(key(indexesBefore));
    for (const name of ['uq_erp_outbox_clave', 'uq_erp_outbox_pago'])
      expect(indexesAfter.find((i) => i.Key_name === name).Non_unique).toBe(0);
    expect(
      indexesAfter
        .filter((i) => Number(i.Seq_in_index) === 1)
        .map((i) => i.Key_name)
        .sort(),
    ).toEqual(
      [
        'PRIMARY',
        'uq_erp_outbox_clave',
        'uq_erp_outbox_pago',
        'idx_erp_outbox_pendientes',
        'idx_erp_outbox_lease',
        'idx_erp_outbox_pedido',
        'idx_erp_outbox_dependencia',
      ].sort(),
    );
    const [table] = await db.query("SHOW TABLE STATUS LIKE 'erp_outbox'");
    expect(table.Engine).toBe('InnoDB');
    expect(
      columnsAfter.find((c) => c.Field === 'payload').Type.toLowerCase(),
    ).toBe('longtext');
    const expected = {
      id: 'int',
      pedido_id: 'int',
      external_id: 'varchar(64)',
      erp_camino: 'varchar(2)',
      tipo: 'varchar(5)',
      clave: 'char(64)',
      clave_pago: 'char(64)',
      hash_payload: 'char(64)',
      payload: 'longtext',
      depende_de: 'int',
      estado: 'varchar(12)',
      accion: 'varchar(14)',
      intentos: 'int',
      proximo_intento: 'datetime',
      vence_lease: 'datetime',
      token_reclamo: 'char(36)',
      ultimo_http: 'smallint',
      ultimo_motivo: 'varchar(100)',
      detalle: 'longtext',
      respuesta: 'longtext',
      creado: 'datetime',
    };
    expect(
      Object.fromEntries(
        columnsAfter.map((c) => [
          c.Field,
          c.Type.toLowerCase().replace(/\b(int|smallint)\(\d+\)/g, '$1'),
        ]),
      ),
    ).toEqual(expected);
  });

  it('REVISION sin cabecera se lee y nunca es reclamada por el worker', async () => {
    await outbox.registrarPagoEnRevision('test-sin-pedido', {
      ...evento,
      moneda: 'USD',
      importeCentavos: null,
      importeOriginal: '10.00',
    });
    const [row] = await filas();
    expect(row).toMatchObject({
      pedido_id: null,
      erp_camino: null,
      estado: 'REVISION',
      payload: {
        cuerpo: null,
        evento: { moneda: 'USD', importeOriginal: '10.00' },
      },
    });
    expect(await outbox.reclamar()).toBeNull();
    await worker.ejecutar();
    expect(peticiones).toHaveLength(0);
  });

  it('sin identificadores no agrupa observaciones potencialmente distintas', async () => {
    const unknown = {
      ...evento,
      operacion: null,
      referencia: null,
      moneda: 'ARS',
      importeOriginal: '100.00',
    };
    await Promise.all([
      outbox.registrarPagoEnRevision('test-observacion', unknown),
      outbox.registrarPagoEnRevision('test-observacion', unknown),
    ]);
    expect(await filas()).toHaveLength(2);
    await worker.ejecutar();
    expect(peticiones).toHaveLength(0);
  });

  it('el mismo pago concurrente entre C y D1 reconoce una ?nica evidencia sin rearmar REVISION', async () => {
    const p = await outbox.crearPedido(pedido());
    const first = await outbox.registrarPagoEnRevision(externalId, evento);
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        i % 2
          ? outbox.registrarPago(p.id, {
              ...evento,
              moneda: 'ARS',
              importeOriginal: '100.0',
            })
          : outbox.registrarPagoEnRevision(externalId, evento),
      ),
    );
    expect(
      results.every((r) => r.id === first.id && r.estado === 'REVISION'),
    ).toBe(true);
    expect(await filas()).toHaveLength(2);
    await worker.ejecutar();
    expect(peticiones.some((x) => x.ruta?.endsWith('/cobro'))).toBe(false);
  });

  it('C y D1 pueden competir por el primer registro con UNIQUE real', async () => {
    const p = await outbox.crearPedido(pedido());
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        i % 2
          ? outbox.registrarPago(p.id, evento)
          : outbox.registrarPagoEnRevision(externalId, evento),
      ),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await filas()).toHaveLength(2);
    expect(peticiones).toHaveLength(0);
  });

  it.each([true, false])('diferencias concurrentes conservan una variante (operacion estable=%s)', async conOperacion => {
    const p = await outbox.crearPedido(pedido());
    const original = { ...evento, operacion: conOperacion ? evento.operacion : null };
    await outbox.registrarPago(p.id, original);
    const other = {
      ...original,
      importeCentavos: 12345,
      moneda: 'ARS',
      importeOriginal: '123.45',
    };
    await Promise.all([
      outbox.registrarPago(p.id, other),
      outbox.registrarPagoEnRevision(externalId, other),
    ]);
    const rows = await filas();
    expect(rows).toHaveLength(3);
    expect(rows.slice(1).every((r) => r.estado === 'REVISION')).toBe(true);
    expect(rows[2].depende_de).toBe(rows[1].id);
    await worker.ejecutar();
    expect(peticiones.some((x) => x.ruta?.endsWith('/cobro'))).toBe(false);
  });

  it('transferencia WG sigue por API con ERP s?lo lectura; mantenimiento conserva revisi?n', async () => {
    const p = await outbox.crearPedido(pedido('transfer'));
    process.env.ERP_SOLO_LECTURA = 'true';
    const payment = await outbox.registrarTransferencia(p.id, {
      referencia: 'test-bank',
      operacion: 'test-bank-op',
      importeCentavos: 10000,
    });
    expect(payment.estado).toBe('PENDIENTE');
    await worker.ejecutar();
    expect((await estadoPedido(p.id)).estado).toBe('APROBADO');
    process.env.TIENDA_MANTENIMIENTO = 'true';
    const p2 = await db.manager.save(Pedido, {
      ...p,
      id: undefined,
      external_id: 'test-bank-late',
      productos: [],
    } as Partial<Pedido>);
    const late = await outbox.registrarTransferencia(p2.id, {
      referencia: 'test-bank-late',
      operacion: 'test-bank-late-op',
      importeCentavos: 10000,
    });
    expect(late.estado).toBe('REVISION');
  });

  it('un fallo SQL en revisi?n revierte la transacci?n y permite reintentar', async () => {
    await db.query(
      "CREATE TRIGGER falla_revision BEFORE INSERT ON erp_outbox FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla aislada'",
    );
    try {
      await expect(
        outbox.registrarPagoEnRevision('test-falla', evento),
      ).rejects.toThrow('falla aislada');
    } finally {
      await db.query('DROP TRIGGER falla_revision');
    }
    expect(await filas()).toHaveLength(0);
    await outbox.registrarPagoEnRevision('test-falla', evento);
    expect(await filas()).toHaveLength(1);
  });

  it('ERP restringido bloquea ORM y back sigue escribiendo con usuario de permisos separados', async () => {
    const schema = isolated.database + '_erp';
    expect(schema).toMatch(/^wetech_d1_test_[a-f0-9]{32}_erp$/);
    const [target] = await db.query(
      'SELECT DATABASE() AS db, @@port AS port, @@hostname AS server',
    );
    expect(target.db).toBe(isolated.database);
    expect(Number(target.port)).toBe(isolated.options.port);
    const existing = await db.query('SHOW DATABASES LIKE ?', [schema]);
    expect(existing).toHaveLength(0);
    console.info(
      JSON.stringify({
        esquemaERPDescartableVerificado: schema,
        host: isolated.options.host,
        port: isolated.options.port,
        server: target.server,
      }),
    );
    await db.query('CREATE DATABASE `' + schema + '`');
    const item = new EntitySchema({
      name: 'D1Item',
      tableName: 'd1_item',
      columns: {
        id: { type: Number, primary: true },
        cantidad: { type: Number },
      },
    });
    const setup = await new DataSource({
      ...isolated.options,
      database: schema,
    }).initialize();
    try {
      await setup.query(
        'CREATE TABLE d1_item (id INT PRIMARY KEY, cantidad INT NOT NULL) ENGINE=InnoDB',
      );
    } finally {
      await setup.destroy();
    }
    const userPassword = randomUUID();
    await db.query("CREATE USER 'test_d1_scoped'@'localhost' IDENTIFIED BY ?", [
      userPassword,
    ]);
    await db.query(
      'GRANT SELECT ON `' + schema + "`.* TO 'test_d1_scoped'@'localhost'",
    );
    await db.query(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON `' +
        isolated.database +
        "`.* TO 'test_d1_scoped'@'localhost'",
    );
    const erp = await new ErpDataSource({
      ...isolated.options,
      database: schema,
      username: 'test_d1_scoped',
      password: userPassword,
      entities: [item],
    }).initialize();
    const back = await new DataSource({
      ...isolated.options,
      username: 'test_d1_scoped',
      password: userPassword,
      entities: [Pedido, PedidoItem, ErpOutbox],
    }).initialize();
    try {
      await expect(
        erp.getRepository(item).insert({ id: 1, cantidad: 2 }),
      ).rejects.toMatchObject({ code: 'ER_TABLEACCESS_DENIED_ERROR' });
      process.env.ERP_SOLO_LECTURA = 'true';
      await expect(
        erp.getRepository(item).save({ id: 1, cantidad: 2 }),
      ).rejects.toMatchObject({ status: 503 });
      expect(await erp.getRepository(item).count()).toBe(0);
      await new ErpOutboxService(back).registrarPagoEnRevision(
        'test-back-escribible',
        evento,
      );
      expect(await filas()).toHaveLength(1);
    } finally {
      await back.destroy();
      await erp.destroy();
    }
  });

  it('reinicio real conserva evidencia e idempotencia sin despacho de REVISION', async () => {
    const first = await outbox.registrarPagoEnRevision('test-reinicio', evento);
    await db.destroy();
    await isolated.restart();
    await db.initialize();
    outbox = new ErpOutboxService(db);
    const again = await outbox.registrarPagoEnRevision('test-reinicio', evento);
    expect(again.id).toBe(first.id);
    expect(again.estado).toBe('REVISION');
    await crearWorker().ejecutar();
    expect(peticiones).toHaveLength(0);
  }, 45000);
});
