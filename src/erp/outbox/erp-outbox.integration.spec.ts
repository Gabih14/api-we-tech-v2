import { ConfigService } from '@nestjs/config';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { createServer as tcpServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createConnection } from 'mysql2/promise';
import { DataSource } from 'typeorm';
import type { PedidoParaERP } from '../contracts/pedido-erp';
import { Pedido } from '../../pedido/entities/pedido.entity';
import { PedidoItem } from '../../pedido/entities/pedido-item.entity';
import { WgApiClient } from '../wg/wg-api.client';
import { WgErpAdapter } from '../wg/wg-erp.adapter';
import { ErpOutbox, type EventoPagoWg } from './erp-outbox.entity';
import { ErpOutboxService } from './erp-outbox.service';
import { ErpOutboxWorker } from './erp-outbox.worker';

const mariadbBin = process.env.ERP_OUTBOX_MARIADB_BIN;
const integration = mariadbBin ? describe : describe.skip;

integration('Outbox WG con MariaDB y HTTP aislados', () => {
  let db: DataSource;
  let outbox: ErpOutboxService;
  let wg: WgErpAdapter;
  let worker: ErpOutboxWorker;
  let pausa: boolean;
  let mysqld: ChildProcess | undefined;
  let directorio: string | undefined;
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
    directorio = mkdtempSync(join(tmpdir(), 'wetech-outbox-'));
    const tcp = tcpServer();
    await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve));
    const port = (tcp.address() as AddressInfo).port;
    await new Promise<void>((resolve) => tcp.close(() => resolve()));
    const password = randomUUID();
    execFileSync(
      join(mariadbBin!, 'mysql_install_db.exe'),
      [`--datadir=${directorio}`, `--port=${port}`, `--password=${password}`],
      { windowsHide: true, timeout: 30000, cwd: directorio },
    );
    mysqld = spawn(
      join(mariadbBin!, 'mysqld.exe'),
      [
        '--no-defaults',
        `--datadir=${directorio}`,
        '--bind-address=127.0.0.1',
        `--port=${port}`,
        '--console',
        '--innodb-buffer-pool-size=32M',
      ],
      { windowsHide: true, stdio: 'ignore', cwd: directorio },
    );
    const conexion = { host: '127.0.0.1', port, password, connectTimeout: 500 };
    const database = 'outbox_aislada';
    for (let intento = 0; ; intento++) {
      let bootstrap;
      try {
        bootstrap = await createConnection({ ...conexion, user: 'root' });
        await bootstrap.query('CREATE DATABASE outbox_aislada');
        break;
      } catch (error) {
        if (intento === 80 || mysqld.exitCode !== null) throw error;
        await delay(100);
      } finally {
        await bootstrap?.end();
      }
    }
    const opciones = {
      ...conexion,
      type: 'mysql' as const,
      username: 'root',
      database,
    };
    const esquema = await new DataSource({
      ...opciones,
      entities: [Pedido, PedidoItem],
      synchronize: true,
    }).initialize();
    try {
      await esquema.query(
        'ALTER TABLE pedido MODIFY total DECIMAL(12,2) NOT NULL',
      );
      await esquema.query(
        readFileSync(
          resolve('migrations/20261207_create_erp_outbox.sql'),
          'utf8',
        ),
      );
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
    if (mysqld && mysqld.exitCode === null && mysqld.signalCode === null) {
      await new Promise<void>((resolve) => {
        mysqld!.once('exit', () => resolve());
        mysqld!.kill();
      });
    }
    if (
      directorio &&
      dirname(resolve(directorio)) === resolve(tmpdir()) &&
      basename(directorio).startsWith('wetech-outbox-')
    ) {
      rmSync(directorio, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 100,
      });
    }
  });

  beforeEach(async () => {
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
    await expect(
      outbox.registrarPago(uno.id, { ...evento, importeCentavos: 777 }),
    ).rejects.toThrow('otro contenido');
    expect(peticiones).toEqual([]);
    await Promise.all([worker.ejecutar(), crearWorker().ejecutar()]);
    expect(peticiones.map((x) => x.ruta)).toEqual([
      '/api/servicio/pedidos',
      `/api/servicio/pedidos/tienda/${externalId}/cobro`,
    ]);
    expect(peticiones[1].cuerpo).toEqual({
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
    expect(peticiones.map((x) => x.metodo)).toEqual(['POST', 'GET', 'POST']);
    expect(peticiones[2].cuerpo).toEqual(peticiones[0].cuerpo);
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
    expect(peticiones[1].cuerpo).toEqual(peticiones[0].cuerpo);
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
    expect((await estadoPedido(p.id)).estado).toBe('APROBADO');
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
      'POST',
      'POST',
      'GET',
      'POST',
    ]);
    expect(peticiones[3].cuerpo).toEqual(peticiones[1].cuerpo);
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
    expect(peticiones).toHaveLength(1);
    expect((await filas())[1]).toMatchObject({
      estado: 'REVISION',
      ultimo_motivo: 'pago_fuera_de_termino',
    });
    expect((await estadoPedido(p.id)).estado).toBe('PENDIENTE');
  });
});
