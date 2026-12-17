import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { disposableMysql } from '../../../test/support/disposable-mysql';
import { Pedido } from '../../pedido/entities/pedido.entity';
import { PedidoItem } from '../../pedido/entities/pedido-item.entity';
import { ErpOutbox } from '../outbox/erp-outbox.entity';
import { PedidoWgProyeccion } from './pedido-wg-proyeccion.entity';
import { PedidoWgProyeccionService } from './pedido-wg-proyeccion.service';

const bin = process.env.WG_PROYECCION_MYSQL_BIN;
const integration = bin ? describe : describe.skip;

integration('D2.2A MySQL 8 descartable, proyección sin WG/HTTP', () => {
  let isolated: Awaited<ReturnType<typeof disposableMysql>>;
  let db: DataSource;
  let service: PedidoWgProyeccionService;
  let pedido: Pedido;
  let columnsBefore: unknown,
    columnsAfter: unknown,
    indexesBefore: unknown,
    indexesAfter: unknown;
  const externalId = 'test-proyeccion-8';
  const raw = (extra: Record<string, unknown> = {}) => ({
    pedido: { id: 12, origen: 'tienda', externalId },
    estado: 'facturado',
    factura: {
      tipo: 'FX',
      comprobante: 'X 00001 00000001',
      numero: '00000001',
      total: '900719925474099312345.123456789',
    },
    saldo: '0.000000001',
    ...extra,
  });

  beforeAll(async () => {
    isolated = await disposableMysql(bin!, 'mysql8');
    const fixture = await new DataSource({
      ...isolated.options,
      entities: [Pedido, PedidoItem],
      synchronize: true,
    }).initialize();
    try {
      await fixture.query(
        'ALTER TABLE pedido MODIFY total DECIMAL(10,2) NOT NULL',
      );
      for (const file of [
        '20261207_create_erp_outbox.sql',
        '20261209_outbox_revision_pagos.sql',
      ])
        await fixture.query(readFileSync(resolve('migrations', file), 'utf8'));
      columnsBefore = await fixture.query('SHOW FULL COLUMNS FROM pedido');
      indexesBefore = await fixture.query('SHOW INDEX FROM erp_outbox');
      // DELIMITER es del cliente. Sólo se separa esta migración revisada y
      // únicamente en el esquema descartable propio, nunca en conexiones .env.
      const sql = readFileSync(
        resolve('migrations/20261210_create_pedido_wg_proyeccion.sql'),
        'utf8',
      ).replaceAll('\r\n', '\n');
      const [table, triggers] = sql.split('DELIMITER $$');
      await fixture.query(table);
      for (const trigger of triggers
        .split('DELIMITER ;')[0]
        .split('$$')
        .map((s) => s.trim())
        .filter(Boolean))
        await fixture.query(trigger);
      columnsAfter = await fixture.query('SHOW FULL COLUMNS FROM pedido');
      indexesAfter = await fixture.query('SHOW INDEX FROM erp_outbox');
    } finally {
      await fixture.destroy();
    }
    db = await new DataSource({
      ...isolated.options,
      entities: [Pedido, PedidoItem, ErpOutbox, PedidoWgProyeccion],
      synchronize: false,
    }).initialize();
    service = new PedidoWgProyeccionService(db);
  }, 60000);
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    await isolated?.close();
  }, 20000);
  beforeEach(async () => {
    for (const table of [
      'pedido_wg_proyeccion',
      'erp_outbox',
      'pedido_item',
      'pedido',
    ])
      await db.query('DELETE FROM ' + table);
    pedido = await db.manager.save(Pedido, {
      external_id: externalId,
      erp_camino: 'WG',
      estado: 'PENDIENTE',
      cliente_cuit: '11111111',
      cliente_nombre: 'Prueba',
      cliente_mail: 'test@example.invalid',
      total: 100,
      metodo_pago: 'online',
    });
  });
  const estado = (fuente: 'PEDIDO' | 'COMPROBANTE_VIGENTE' = 'PEDIDO') =>
    service.consultar(pedido.id, fuente);
  async function insertarDirecto(pedidoId: number, referencia = externalId) {
    return db.query(
      `INSERT INTO pedido_wg_proyeccion
      (pedido_id, fuente, external_id, secuencia, token, iniciada_en_ms, estado)
      VALUES (?, 'PEDIDO', ?, 1, ?, 1, 'EN_CURSO')`,
      [pedidoId, referencia, randomUUID()],
    );
  }

  it('migra después de C/D1 sin cambiar columnas de pedido ni índices/tipo de outbox', async () => {
    expect(columnsAfter).toEqual(columnsBefore);
    expect(indexesAfter).toEqual(indexesBefore);
    const columns = await db.query(
      'SHOW FULL COLUMNS FROM pedido_wg_proyeccion',
    );
    expect(columns.filter((c) => c.Key === 'PRI').map((c) => c.Field)).toEqual([
      'pedido_id',
      'fuente',
    ]);
    expect(columns.find((c) => c.Field === 'ultima_valida').Type).toBe('json');
    expect(columns.find((c) => c.Field === 'secuencia').Type).toBe(
      'bigint unsigned',
    );
    const outbox = await db.query(
      "SHOW COLUMNS FROM erp_outbox WHERE Field IN ('pedido_id','erp_camino','tipo')",
    );
    expect(outbox.find((c) => c.Field === 'tipo').Type).toBe('varchar(5)');
    expect(
      outbox.filter((c) => c.Field !== 'tipo').every((c) => c.Null === 'YES'),
    ).toBe(true);
    expect(await db.query('SHOW TRIGGERS')).toHaveLength(3);
    const indexes = await db.query('SHOW INDEX FROM pedido_wg_proyeccion');
    expect(
      indexes.find(
        (i) => i.Key_name === 'uq_pedido_wg_proyeccion_external_fuente',
      ).Non_unique,
    ).toBe(0);
  });

  it('persiste importes/campos D2 exactos y no modifica pedido ni outbox', async () => {
    const antes = await db.manager.findOneByOrFail(Pedido, { id: pedido.id });
    await service.registrarRespuesta(
      await service.iniciar(pedido.id, 'PEDIDO'),
      {
        status: 200,
        cuerpo: raw({ reservaVencida: null, pagoAVerificar: false }),
      },
    );
    const result = (await estado())!;
    expect(result.fila.estado).toBe('VALIDO');
    expect(result.fila.ultima_valida).toMatchObject({
      dato: {
        saldo: { valor: '0.000000001' },
        situacionSaldo: 'PARCIAL',
        factura: {
          valor: {
            total: { valor: '900719925474099312345.123456789' },
            numero: { valor: '00000001' },
          },
        },
        reserva: {
          vencida: { estado: 'NULO' },
          pagoAVerificar: { valor: false },
          vence: { estado: 'AUSENTE' },
        },
      },
    });
    expect(result.antiguedadUltimaValidaMs).toMatch(/^\d+$/);
    expect(await db.manager.findOneByOrFail(Pedido, { id: pedido.id })).toEqual(
      antes,
    );
    expect(await db.manager.count(ErpOutbox)).toBe(0);
  });

  it('rechaza NG por servicio y SQL; deja operativas sus actualizaciones legítimas', async () => {
    await db.manager.update(Pedido, pedido.id, { erp_camino: 'NG' });
    await expect(service.iniciar(pedido.id, 'PEDIDO')).rejects.toThrow(
      'exclusiva',
    );
    await expect(insertarDirecto(pedido.id)).rejects.toThrow();
    await db.manager.update(Pedido, pedido.id, { estado: 'APROBADO' });
    expect(
      (await db.manager.findOneByOrFail(Pedido, { id: pedido.id })).estado,
    ).toBe('APROBADO');
    expect(await db.manager.count(PedidoWgProyeccion)).toBe(0);
  });

  it('FK/identidad impiden huérfanos, referencia cruzada, cambio de camino y borrado', async () => {
    await expect(insertarDirecto(999999)).rejects.toThrow();
    await expect(insertarDirecto(pedido.id, 'test-otro')).rejects.toThrow();
    await expect(
      insertarDirecto(pedido.id, externalId.toUpperCase()),
    ).rejects.toThrow();
    await service.iniciar(pedido.id, 'PEDIDO');
    await expect(
      db.manager.update(Pedido, pedido.id, { erp_camino: 'NG' }),
    ).rejects.toThrow();
    await expect(
      db.manager.update(Pedido, pedido.id, { external_id: 'test-cambio' }),
    ).rejects.toThrow();
    await expect(db.manager.delete(Pedido, pedido.id)).rejects.toThrow();
    await expect(
      db.query(
        "UPDATE pedido_wg_proyeccion SET fuente='COMPROBANTE_VIGENTE' WHERE pedido_id=?",
        [pedido.id],
      ),
    ).rejects.toThrow();
    expect(await db.manager.count(PedidoWgProyeccion)).toBe(1);
  });

  it('12 inicios concurrentes tienen secuencias únicas; sólo el último publica', async () => {
    const otraInstancia = new PedidoWgProyeccionService(db);
    const tickets = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        (i % 2 ? service : otraInstancia).iniciar(pedido.id, 'PEDIDO'),
      ),
    );
    expect(new Set(tickets.map((t) => t.secuencia)).size).toBe(12);
    const results = await Promise.all(
      tickets.map((ticket) =>
        service.registrarRespuesta(ticket, {
          status: 200,
          cuerpo: raw({ saldo: ticket.secuencia + '.0000' }),
        }),
      ),
    );
    expect(results.filter((r) => r.aplicada)).toHaveLength(1);
    expect((await estado())!.fila.ultima_valida).toMatchObject({
      dato: { saldo: { valor: '12.0000' } },
    });
  });

  it('fallo nuevo conserva la válida y rechaza éxito viejo aunque termine después', async () => {
    await service.registrarRespuesta(
      await service.iniciar(pedido.id, 'PEDIDO'),
      { status: 200, cuerpo: raw() },
    );
    const previa = (await estado())!.fila;
    const viejo = await service.iniciar(pedido.id, 'PEDIDO');
    const nuevo = await service.iniciar(pedido.id, 'PEDIDO');
    await service.registrarError(nuevo, { codigo: 'RED' });
    expect(
      await service.registrarRespuesta(viejo, {
        status: 200,
        cuerpo: raw({ saldo: '0' }),
      }),
    ).toEqual({ aplicada: false, motivo: 'ATRASADA' });
    const posterior = (await estado())!;
    expect(posterior.fila.ultima_valida).toEqual(previa.ultima_valida);
    expect(posterior.fila.valida_en_ms).toBe(previa.valida_en_ms);
    expect(posterior.fila.estado).toBe('ERROR');
    expect(posterior.fila.error).toEqual({ codigo: 'RED' });
    expect(posterior.fila.observacion).toBeNull();
  });

  it('repeticiones concurrentes no reescriben; diferencias del mismo ticket se rechazan', async () => {
    const ticket = await service.iniciar(pedido.id, 'PEDIDO');
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        service.registrarRespuesta(ticket, { status: 200, cuerpo: raw() }),
      ),
    );
    expect(results.filter((r) => r.aplicada)).toHaveLength(1);
    const antes = (await estado())!.fila;
    await expect(
      service.registrarRespuesta(ticket, {
        status: 200,
        cuerpo: raw({ saldo: '0' }),
      }),
    ).rejects.toThrow('otro resultado');
    expect((await estado())!.fila).toEqual(antes);
  });

  it('pedido y comprobante tienen orden y datos independientes, aun si una fuente falla', async () => {
    const a = await service.iniciar(pedido.id, 'PEDIDO');
    const b = await service.iniciar(pedido.id, 'COMPROBANTE_VIGENTE');
    const doc = {
      tipo: 'FX',
      comprobante: 'X 00001 00000001',
      total: '100.0000',
    };
    await service.registrarRespuesta(b, {
      status: 200,
      cuerpo: {
        original: doc,
        vigente: { ...doc, tipo: 'FB', comprobante: 'B 00001 00000002' },
        numeroReusado: true,
      },
    });
    await service.registrarRespuesta(a, { status: 200, cuerpo: raw() });
    const vigente = (await estado('COMPROBANTE_VIGENTE'))!.fila;
    expect(vigente.ultima_valida).toMatchObject({
      dato: {
        original: { valor: { tipo: { valor: 'FX' } } },
        vigente: { valor: { tipo: { valor: 'FB' } } },
        numeroReusado: { valor: true },
      },
    });
    await service.registrarError(
      await service.iniciar(pedido.id, 'COMPROBANTE_VIGENTE'),
      { codigo: 'HTTP', http: 404 },
    );
    expect((await estado('COMPROBANTE_VIGENTE'))!.fila.ultima_valida).toEqual(
      vigente.ultima_valida,
    );
    expect((await estado())!.fila.estado).toBe('VALIDO');
    expect(await db.manager.count(PedidoWgProyeccion)).toBe(2);
  });

  it('NC, reemplazo, inválidos e incertidumbre quedan en revisión, sin acreditar reintegro', async () => {
    await service.registrarRespuesta(
      await service.iniciar(pedido.id, 'PEDIDO'),
      {
        status: 200,
        cuerpo: raw({
          estado: 'cancelado',
          saldo: '0.00',
          aDevolver: '100.0000',
          notaCredito: {
            tipo: 'NC',
            comprobante: 'NC 00001 00000001',
            total: '100.0000',
          },
          reemplazaA: { tipo: 'FX', comprobante: 'X 00001 00000001' },
          reservaVencida: 'false',
        }),
      },
    );
    const { fila } = (await estado())!;
    expect(fila.estado).toBe('REVISION');
    expect(fila.ultima_valida).toBeNull();
    expect(fila.observacion).toMatchObject({
      dato: {
        reserva: { vencida: { estado: 'INVALIDO' } },
        notaCredito: { estado: 'VALIDO' },
        reemplazaA: { estado: 'VALIDO' },
        devolucion: {
          dineroDevuelto: 'NO_ACREDITADO_POR_ESTE_CONTRATO',
          aDevolver: { estado: 'NO_CONFIRMADO', decimalObservado: '100.0000' },
        },
      },
    });
    expect(
      (await db.manager.findOneByOrFail(Pedido, { id: pedido.id })).estado,
    ).toBe('PENDIENTE');
  });

  it('identidad remota cruzada no reemplaza los valores válidos previos', async () => {
    await service.registrarRespuesta(
      await service.iniciar(pedido.id, 'PEDIDO'),
      { status: 200, cuerpo: raw() },
    );
    const antes = (await estado())!.fila.ultima_valida;
    await service.registrarRespuesta(
      await service.iniciar(pedido.id, 'PEDIDO'),
      {
        status: 200,
        cuerpo: raw({
          pedido: { id: 1, origen: 'tienda', externalId: 'test-otro' },
        }),
      },
    );
    const { fila } = (await estado())!;
    expect(fila.error?.codigo).toBe('CONTRATO_INVALIDO');
    expect(fila.ultima_valida).toEqual(antes);
  });

  it('contadores mayores que Number.MAX_SAFE_INTEGER se incrementan sin pérdida', async () => {
    await service.iniciar(pedido.id, 'PEDIDO');
    await db.query(
      "UPDATE pedido_wg_proyeccion SET secuencia='9007199254740993' WHERE pedido_id=?",
      [pedido.id],
    );
    const t = await service.iniciar(pedido.id, 'PEDIDO');
    expect(t.secuencia).toBe('9007199254740994');
    await service.registrarRespuesta(t, { status: 200, cuerpo: raw() });
    expect((await estado())!.fila.secuencia).toBe(t.secuencia);
  });

  it('fallo SQL de publicación revierte todo y permite reintentar el ticket', async () => {
    const ticket = await service.iniciar(pedido.id, 'PEDIDO');
    await db.query(
      "CREATE TRIGGER falla_proyeccion BEFORE UPDATE ON pedido_wg_proyeccion FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fallo aislado'",
    );
    try {
      await expect(
        service.registrarRespuesta(ticket, { status: 200, cuerpo: raw() }),
      ).rejects.toThrow('fallo aislado');
    } finally {
      await db.query('DROP TRIGGER falla_proyeccion');
    }
    expect((await estado())!.fila.estado).toBe('EN_CURSO');
    await expect(
      service.registrarRespuesta(ticket, { status: 200, cuerpo: raw() }),
    ).resolves.toMatchObject({ aplicada: true });
  });

  it('reinicio de MySQL/servicio conserva orden, último válido y rechazo de atrasados', async () => {
    await service.registrarRespuesta(
      await service.iniciar(pedido.id, 'PEDIDO'),
      { status: 200, cuerpo: raw() },
    );
    const antes = (await estado())!.fila.ultima_valida;
    const viejo = await service.iniciar(pedido.id, 'PEDIDO');
    const nuevo = await service.iniciar(pedido.id, 'PEDIDO');
    await db.destroy();
    await isolated.restart();
    await db.initialize();
    service = new PedidoWgProyeccionService(db);
    await service.registrarError(nuevo, { codigo: 'TLS' });
    expect(
      await service.registrarRespuesta(viejo, {
        status: 200,
        cuerpo: raw({ saldo: '0' }),
      }),
    ).toEqual({ aplicada: false, motivo: 'ATRASADA' });
    expect((await estado())!.fila.ultima_valida).toEqual(antes);
  }, 45000);

  it('un error atrasado no reemplaza el éxito del intento más nuevo', async () => {
    const viejo = await service.iniciar(pedido.id, 'PEDIDO');
    const nuevo = await service.iniciar(pedido.id, 'PEDIDO');
    await service.registrarRespuesta(nuevo, { status: 200, cuerpo: raw() });
    const antes = (await estado())!.fila;
    expect(await service.registrarError(viejo, { codigo: 'RED' })).toEqual({
      aplicada: false,
      motivo: 'ATRASADA',
    });
    expect((await estado())!.fila).toEqual(antes);
  });

  it('calcula antigüedad desde el último válido, no desde el último intento fallido', async () => {
    await service.registrarRespuesta(
      await service.iniciar(pedido.id, 'PEDIDO'),
      { status: 200, cuerpo: raw() },
    );
    const [clock] = await db.query(
      'SELECT CAST(CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED) AS CHAR) AS ahora',
    );
    const valida = (BigInt(clock.ahora) - 60000n).toString();
    await db.query(
      'UPDATE pedido_wg_proyeccion SET valida_en_ms=? WHERE pedido_id=?',
      [valida, pedido.id],
    );
    await service.registrarError(await service.iniciar(pedido.id, 'PEDIDO'), {
      codigo: 'RED',
    });
    const result = (await estado())!;
    expect(result.fila.valida_en_ms).toBe(valida);
    expect(BigInt(result.antiguedadUltimaValidaMs!)).toBeGreaterThanOrEqual(
      60000n,
    );
  });

  it('la protección del padre ve proyecciones nuevas incluso con snapshot MySQL previo', async () => {
    const runner = db.createQueryRunner();
    await runner.startTransaction('REPEATABLE READ');
    try {
      await runner.query('SELECT COUNT(*) FROM pedido_wg_proyeccion');
      await service.iniciar(pedido.id, 'PEDIDO');
      await expect(
        runner.manager.update(Pedido, pedido.id, { erp_camino: 'NG' }),
      ).rejects.toThrow();
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
    expect(
      (await db.manager.findOneByOrFail(Pedido, { id: pedido.id })).erp_camino,
    ).toBe('WG');
  });
});
