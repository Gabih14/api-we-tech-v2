// Ejecución MANUAL: escribe solamente fixtures en una base exclusiva de ensayo.
// No importa AppModule, dotenv, clientes HTTP, Nave ni workers.
'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { DataSource } = require('typeorm');
const {
  CheckoutWgIntento,
} = require('../../dist/src/erp/checkout-wg/checkout-wg-intento.entity');
const {
  CheckoutWgIntentoService,
} = require('../../dist/src/erp/checkout-wg/checkout-wg-intento.service');

async function main() {
  const phase = process.argv[2];
  assert(
    ['exercise', 'restart', 'v4-exercise', 'v4-restart'].includes(phase),
    'Fase no autorizada',
  );
  for (const [k, v] of Object.entries({
    APP_ENV: 'test',
    ERP_SOLO_LECTURA: 'true',
    TIENDA_MANTENIMIENTO: 'true',
    WG_API_ACTIVA: 'false',
    WG_DESPACHO_ACTIVO: 'false',
    WG_LECTURAS_ACTIVAS: 'false',
  }))
    assert.equal(process.env[k], v, 'Flags de ensayo requeridos');
  const c = JSON.parse(fs.readFileSync('/run/secrets/checkout.json', 'utf8'));
  assert.deepEqual(Object.keys(c).sort(), [
    'hostname',
    'password',
    'user',
    'uuid',
  ]);
  assert.equal(c.user, 'checkout_test');
  assert.equal(typeof c.password, 'string');
  assert(c.password.length > 0);
  assert(/^[a-f0-9-]{36}$/i.test(c.uuid));
  assert(typeof c.hostname === 'string' && c.hostname.length > 0);
  const options = {
    type: 'mysql',
    host: 'mysql_wetech_prueba',
    port: 3306,
    database: 'we_tech_checkout_test',
    username: c.user,
    password: c.password,
    entities: [CheckoutWgIntento],
    synchronize: false,
    migrationsRun: false,
    logging: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    extra: { decimalNumbers: false, connectionLimit: 5 },
    connectTimeout: 5000,
  };
  const sources = [];
  async function connect() {
    const ds = new DataSource(options);
    sources.push(ds);
    await ds.initialize();
    const [id] = await ds.query(
      'SELECT DATABASE() db, @@server_uuid uuid, @@hostname hostname, VERSION() version',
    );
    assert.equal(id.db, options.database);
    assert.equal(id.uuid.toLowerCase(), c.uuid.toLowerCase());
    assert.equal(id.hostname, c.hostname);
    assert.equal(id.version.split('-')[0], '8.0.46');
    // Rechazar privilegios globales, otras bases, DDL, DELETE, roles y GRANT OPTION.
    const grants = (await ds.query('SHOW GRANTS')).map((r) =>
      String(Object.values(r)[0]),
    );
    const allowed =
      /^GRANT (SELECT, INSERT, UPDATE) ON `we_tech_checkout_test`\.`checkout_wg_intento` TO /;
    assert(
      grants.some((g) => allowed.test(g)),
      'Se requieren permisos exactos de tabla',
    );
    assert(
      grants.every(
        (g) =>
          (allowed.test(g) || /^GRANT USAGE ON \*\.\* TO /.test(g)) &&
          !/WITH GRANT OPTION/.test(g),
      ),
      'Permisos excesivos',
    );
    const tables = await ds.query('SHOW FULL TABLES');
    assert.equal(tables.length, 1, 'Base exclusiva de checkout requerida');
    assert.equal(Object.values(tables[0])[0], 'checkout_wg_intento');
    return ds;
  }
  try {
    const a = await connect();
    if (phase.startsWith('v4-')) {
      // V3 -> V4 completo; catalogo, ruta, tarifa, cupon y WG son ficticios.
      const {
        ensayoFlujoV4,
      } = require('../../dist/src/erp/checkout-wg/ensayo/flujo-v4');
      const file = '/evidence/checkout-v4.json';
      const previa =
        phase === 'v4-restart'
          ? JSON.parse(fs.readFileSync(file, 'utf8'))
          : null;
      assert(
        previa || !fs.existsSync(file),
        'Conservar evidencia anterior; usar otro directorio para repetir',
      );
      const r = await ensayoFlujoV4(
        phase.slice(3),
        [a, await connect()],
        previa,
      );
      if (r.evidencia)
        fs.writeFileSync(file, JSON.stringify(r.evidencia), {
          mode: 0o600,
          flag: 'wx',
        });
      console.log('OK ' + phase + ': ' + r.resumen);
      return;
    }
    const service = new CheckoutWgIntentoService(a);
    const evidence = '/evidence/checkout-restart.json';
    if (phase === 'restart') {
      const x = JSON.parse(fs.readFileSync(evidence, 'utf8'));
      const row = await service.consultar(x.id, x.scope);
      assert.equal(row.estado, 'PAGO_INCIERTO');
      const replay = await service.crear(x.scope, x.key, x.request, {});
      assert.equal(replay.id, x.id);
      assert.equal(replay.externalId, x.externalId);
      assert.equal(replay.cotizacion.totalCentavos, x.total);
      assert.equal(
        (await service.iniciarPreparacionPago(x.id, x.scope)).adquirido,
        false,
      );
      assert.equal(
        (await service.iniciarConciliacionPago(x.id, x.scope)).adquirido,
        true,
      );
      console.log(
        'OK restart: persistencia, replay y conciliacion sin nueva creacion',
      );
      return;
    }
    assert(
      !fs.existsSync(evidence),
      'Conservar evidencia anterior; usar otro directorio para repetir',
    );
    const b = await connect();
    const other = new CheckoutWgIntentoService(b);
    const scope = 'test-owner-' + randomUUID();
    const key = 'test-key-' + randomUUID();
    const request = {
      medio: 'online',
      productos: [{ sku: 'TEST-SKU', cantidad: 2 }],
    };
    async function snapshot(price = '10.01') {
      const [r] = await a.query(
        'SELECT CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED) ahora',
      );
      const now = Number(r.ahora);
      return {
        moneda: 'PES',
        observadoEnMs: now,
        vigenteHastaMs: now + 29000,
        items: [
          {
            id: 'TEST-SKU',
            padre: null,
            esPadre: false,
            visible: true,
            discontinuado: false,
            disponibleWeb: '20.000000',
            precios: { MINORISTA: { precio: price, moneda: 'PES' } },
          },
        ],
      };
    }
    const snap = await snapshot();
    const rows = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 ? service : other).crear(scope, key, request, snap),
      ),
    );
    assert.equal(new Set(rows.map((r) => r.id)).size, 1);
    const row = rows[0];
    const [{ n }] = await a.query(
      'SELECT COUNT(*) n FROM checkout_wg_intento WHERE id=?',
      [row.id],
    );
    assert.equal(Number(n), 1);
    const replay = await service.crear(
      scope,
      key,
      request,
      await snapshot('99.99'),
    );
    assert.equal(replay.cotizacion.totalCentavos, '2002');
    await assert.rejects(
      service.crear(scope, key, { ...request, medio: 'transfer' }, snap),
      (e) => e.getStatus?.() === 409,
    );
    await assert.rejects(
      service.consultar(row.id, scope + '-otro'),
      (e) => e.getStatus?.() === 404,
    );
    assert.equal(
      (await service.iniciarPreparacionPago(row.id, scope)).adquirido,
      false,
    );
    const claims = await Promise.all([
      service.iniciarReserva(row.id, scope),
      other.iniciarReserva(row.id, scope),
    ]);
    assert.equal(claims.filter((c) => c.adquirido).length, 1);
    const token = claims.find((c) => c.adquirido).token;
    await service.registrarReserva(row.id, scope, token, { status: 503 });
    assert.equal(
      (await service.consultar(row.id, scope)).estado,
      'RESERVA_INCIERTA',
    );
    assert.equal(
      (await service.iniciarReserva(row.id, scope)).adquirido,
      false,
    );
    const query = await service.iniciarConciliacionReserva(row.id, scope);
    assert.equal(query.adquirido, true);
    await service.registrarReserva(row.id, scope, token, {
      status: 422,
      cuerpo: { detalle: { noHay: true } },
    });
    assert.equal(
      (await service.consultar(row.id, scope)).estado,
      'RESERVA_INCIERTA',
    );
    // Exclusivamente fixture: no se consulta ni se reserva en WG.
    const confirmed = {
      status: 200,
      cuerpo: {
        pedido: { id: 1, origen: 'tienda', externalId: row.externalId },
        estado: 'reservado',
        reservaVence: new Date(Date.now() + 600000).toISOString(),
      },
    };
    assert.equal(
      (await service.registrarReserva(row.id, scope, query.token, confirmed))
        .estado,
      'RESERVADO',
    );
    const pay = await service.iniciarPreparacionPago(row.id, scope);
    assert.equal(pay.adquirido, true);
    await service.registrarPreparacionPago(row.id, scope, pay.token, {
      tipo: 'INCIERTO',
    });
    assert.equal(
      (await other.consultar(row.id, scope)).estado,
      'PAGO_INCIERTO',
    );
    const large = await service.crear(
      scope,
      'test-large-' + randomUUID(),
      request,
      await snapshot('9007199254740993.01'),
    );
    const [decimal] = await a.query(
      'SELECT total_centavos FROM checkout_wg_intento WHERE id=?',
      [large.id],
    );
    assert.equal(decimal.total_centavos, '1801439850948198602');
    assert.equal(large.cotizacion.totalCentavos, decimal.total_centavos);
    // Rollback real de una escritura ficticia, sin modificar datos ajenos.
    await assert.rejects(
      a.transaction(async (m) => {
        await m.query(
          "UPDATE checkout_wg_intento SET error=JSON_OBJECT('codigo','VENCIMIENTO') WHERE id=?",
          [large.id],
        );
        throw new Error('rollback-controlado');
      }),
      /rollback-controlado/,
    );
    const [rolled] = await a.query(
      'SELECT error FROM checkout_wg_intento WHERE id=?',
      [large.id],
    );
    assert.equal(rolled.error, null);
    // Constraint UNIQUE real, a traves de la segunda conexion.
    const entity = await a.manager.findOneByOrFail(CheckoutWgIntento, {
      id: large.id,
    });
    await assert.rejects(
      b.manager.insert(CheckoutWgIntento, {
        ...entity,
        id: randomUUID(),
        external_id: 'test-' + randomUUID(),
      }),
      (e) => e.driverError?.code === 'ER_DUP_ENTRY',
    );
    fs.writeFileSync(
      evidence,
      JSON.stringify({
        id: row.id,
        externalId: row.externalId,
        scope,
        key,
        request,
        total: row.cotizacion.totalCentavos,
      }),
      { mode: 0o600, flag: 'wx' },
    );
    console.log(
      'OK exercise: concurrencia, UNIQUE, titularidad, precision, rollback y estados; WG/pago simulados',
    );
  } finally {
    await Promise.all(
      sources.filter((d) => d.isInitialized).map((d) => d.destroy()),
    );
  }
}
main().catch(() => {
  // No imprimir objetos de error: pueden contener opciones de conexion o consultas.
  console.error(
    'FALLO: detener el procedimiento; revisar de forma privada. No se limpio ni reintento el ensayo.',
  );
  process.exitCode = 1;
});
