'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const C = require('./common.cjs');

async function main() {
  const phase = process.argv[2];
  assert(['inspect', 'prepare'].includes(phase));
  const c = C.configuracion(true);
  if (phase === 'prepare') C.autorizar('PREPARAR_V5_DESCARTABLE');
  const mysql = require('mysql2/promise');
  const connection = await mysql.createConnection(C.opciones(c, false));
  let ds;
  try {
    const query = async (sql, args) => (await connection.query(sql, args))[0];
    const identity = await C.identidad(query, c);
    const schemas = await query('SHOW DATABASES');
    assert.deepEqual(
      schemas
        .map((s) => s.Database)
        .filter(
          (s) =>
            ![
              'mysql',
              'sys',
              'information_schema',
              'performance_schema',
            ].includes(s),
        ),
      [],
      'Servidor debe estar vacio y ser nuevo',
    );
    if (phase === 'inspect') {
      C.evidencia('inspeccion', {
        fase: phase,
        ...identity,
        manifestSha256: c.manifestSha256,
        esquemasDeNegocio: 0,
      });
      console.log(
        JSON.stringify({
          fase: phase,
          identidadVerificada: true,
          esquemasDeNegocio: 0,
          version: identity.version,
        }),
      );
      return;
    }
    assert(
      !fs.existsSync('/run/private/app.json'),
      'No sobrescribir credenciales de un ensayo previo',
    );
    const inspeccion = JSON.parse(
      fs.readFileSync('/evidence/inspeccion.json', 'utf8'),
    );
    assert.equal(inspeccion.uuid, identity.uuid);
    assert.equal(inspeccion.manifestSha256, c.manifestSha256);
    assert.equal(
      C.sha(fs.readFileSync('/evidence/inspeccion.json')),
      fs.readFileSync('/evidence/inspeccion.json.sha256', 'utf8').split(' ')[0],
    );
    await query(
      'CREATE DATABASE `' +
        C.DB +
        '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
    );
    await connection.changeUser({ database: C.DB });
    // Dependencia V4: guard original exige base vacia. Solo prepara estructura;
    // no ejecuta reservas, cotizaciones ni suites V3/V4.
    await query(
      'SET @checkout_expected_uuid=?, @checkout_expected_hostname=?',
      [c.uuid, c.hostname],
    );
    const ejecutarArchivo = async (file) => {
      const sql = fs.readFileSync(
        path.join(C.ROOT, 'migrations', file),
        'utf8',
      );
      for (const s of sql
        .replace(/--[^\n]*/g, '')
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean))
        await query(s);
    };
    await ejecutarArchivo('20261212_create_checkout_wg_intento.sql');
    const e = C.entidades();
    ds = new e.orm.DataSource({
      type: 'mysql',
      ...C.opciones(c),
      username: c.user,
      entities: e.lista,
      synchronize: false,
      migrationsRun: false,
      logging: false,
    });
    await ds.initialize();
    const runner = ds.createQueryRunner();
    try {
      // Construye unicamente la tabla ficticia pedido desde columnas reales,
      // sin relaciones ajenas y sin synchronize/ALTER de tablas existentes.
      await runner.createTable(
        e.orm.Table.create(ds.getMetadata(e.Pedido), ds.driver),
        false,
        false,
        false,
      );
    } finally {
      await runner.release();
    }
    await ejecutarArchivo('20261207_create_erp_outbox.sql');
    await ejecutarArchivo('20261209_outbox_revision_pagos.sql');
    const pedido = (external_id, erp_camino) =>
      ds.manager.create(e.Pedido, {
        cliente_cuit: 'TEST-NO-FISCAL',
        cliente_nombre: 'CLIENTE FICTICIO',
        cliente_mail: 'fixture@example.invalid',
        cliente_ubicacion: 'TEST',
        external_id,
        erp_camino,
        total: 100,
        estado: 'PENDIENTE',
        metodo_pago: 'online',
      });
    await ds.manager.save(e.Pedido, pedido('test-ng-no-tocar', 'NG'));
    for (let i = 1; i <= 64; i++)
      await ds.manager.save(e.Pedido, pedido(`test-fin-v5-${i}`, 'WG'));
    await ds.manager.save(
      e.CheckoutWgIntento,
      ds.manager.create(e.CheckoutWgIntento, {
        id: '00000000-0000-4000-8000-000000000001',
        ambito_hash: 'a'.repeat(64),
        clave_hash: 'b'.repeat(64),
        solicitud_hash: 'c'.repeat(64),
        external_id: 'test-v4-no-tocar',
        estado: 'COTIZADO',
        solicitud: { medio: 'online', productos: [] },
        cotizacion: {},
        total_centavos: '10001',
        reserva: null,
        pago: null,
        error: null,
        creado_ms: '1',
        actualizado_ms: '1',
      }),
    );
    await ds.manager.save(
      e.ErpOutbox,
      ds.manager.create(e.ErpOutbox, {
        pedido_id: 1,
        external_id: 'test-ng-no-tocar',
        erp_camino: 'NG',
        tipo: 'ALTA',
        clave: 'd'.repeat(64),
        clave_pago: null,
        hash_payload: 'e'.repeat(64),
        payload: { tipo: 'ALTA', cuerpo: {} },
        depende_de: null,
        estado: 'PENDIENTE',
        accion: 'ENVIAR',
        intentos: 0,
        proximo_intento: new Date('2026-01-01T00:00:00Z'),
        vence_lease: null,
        token_reclamo: null,
        ultimo_http: null,
        ultimo_motivo: null,
        detalle: null,
        respuesta: null,
        creado: new Date('2026-01-01T00:00:00Z'),
      }),
    );
    const snapshot = async () => {
      const result = {};
      for (const table of ['checkout_wg_intento', 'pedido', 'erp_outbox']) {
        result[table] = {
          ddl: C.sha(
            JSON.stringify(await query('SHOW CREATE TABLE `' + table + '`')),
          ),
          datos: C.sha(
            JSON.stringify(
              await query('SELECT * FROM `' + table + '` ORDER BY id'),
            ),
          ),
        };
      }
      return result;
    };
    const before = await snapshot();
    await query('SET @v5_expected_uuid=?, @v5_expected_hostname=?', [
      c.uuid,
      c.hostname,
    ]);
    const migration = fs.readFileSync(
      path.join(C.ROOT, 'migrations/20261216_checkout_wg_pago.sql'),
      'utf8',
    );
    for (const statement of C.validarMigracion(migration))
      await query(statement);
    const after = await snapshot();
    assert.deepEqual(after, before, 'V5 altero dependencias preexistentes');
    const constraints = await query(
      "SELECT CONSTRAINT_TYPE tipo, COUNT(*) n FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=? AND TABLE_NAME='checkout_wg_pago' GROUP BY CONSTRAINT_TYPE ORDER BY CONSTRAINT_TYPE",
      [C.DB],
    );
    assert.equal(
      Number(constraints.find((r) => r.tipo === 'FOREIGN KEY')?.n),
      4,
    );
    assert.equal(Number(constraints.find((r) => r.tipo === 'UNIQUE')?.n), 3);
    assert.equal(Number(constraints.find((r) => r.tipo === 'CHECK')?.n), 3);
    const app = {
      ...c,
      user: 'v5_test',
      password: randomBytes(32).toString('hex'),
    };
    await query("CREATE USER 'v5_test'@'%' IDENTIFIED BY ?", [app.password]);
    for (const table of [
      'checkout_wg_intento',
      'checkout_wg_pago',
      'erp_outbox',
    ]) {
      await query(
        'GRANT SELECT, INSERT, UPDATE ON `' +
          C.DB +
          '`.`' +
          table +
          "` TO 'v5_test'@'%'",
      );
    }
    await query('GRANT SELECT ON `' + C.DB + "`.`pedido` TO 'v5_test'@'%'");
    fs.writeFileSync('/run/private/app.json', JSON.stringify(app), {
      mode: 0o600,
      flag: 'wx',
    });
    C.evidencia('preparacion', {
      ...identity,
      manifestSha256: c.manifestSha256,
      migracionSha256: C.sha(migration),
      dependenciasAntes: before,
      dependenciasDespues: after,
      constraints,
      fixturesPersonales: false,
      pedidoFixtureCompletoSinRelaciones: true,
      tablasNGPreservadas: true,
    });
    console.log(
      JSON.stringify({
        fase: phase,
        migracionAplicadaSoloDescartable: true,
        tablasPreviasSinCambios: true,
      }),
    );
  } finally {
    if (ds?.isInitialized) await ds.destroy();
    await connection.end();
  }
}
main().catch((error) => {
  console.error(
    JSON.stringify({
      fase: 'preparacion',
      ok: false,
      codigo: /^[A-Z0-9_]{1,80}$/.test(error.code || '')
        ? error.code
        : 'ENSAYO_BLOQUEADO',
    }),
  );
  process.exitCode = 1;
});
