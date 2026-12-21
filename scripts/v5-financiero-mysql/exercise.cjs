'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const C = require('./common.cjs');

function puerto(e) {
  const llamadas = [];
  const ok = () => ({
    status: 200,
    cuerpo: {
      pedido: { id: 7, origen: 'tienda', externalId: e.externalId },
      estado: 'facturado',
      saldo: '0.00',
      factura: { tipo: 'FX', comprobante: 'X 00001 00000001', total: '100.01' },
    },
  });
  const p = {
    habilitado: true,
    llamadas,
    respuesta: ok(),
    enviar: async (id, body) => {
      llamadas.push({
        metodo: 'MOCK_ENVIAR',
        identidad: C.sha(id + body.operacion),
      });
      return p.respuesta;
    },
    consultar: async (id, operacion) => {
      llamadas.push({
        metodo: 'MOCK_CONSULTAR',
        identidad: C.sha(id + operacion),
      });
      return p.respuesta;
    },
  };
  return p;
}
// Inyeccion exclusivamente de ensayo, alrededor de COMMIT REAL InnoDB.
// 'despues' simula ACK perdido tras COMMIT confirmado, no perdida de paquetes.
function fallosCommit(ds, plan) {
  const original = ds.createQueryRunner.bind(ds);
  ds.createQueryRunner = (...args) => {
    const runner = original(...args),
      commit = runner.commitTransaction.bind(runner);
    runner.commitTransaction = async () => {
      const fallo = plan.shift();
      if (fallo === 'antes') throw Error('FALLO_INYECTADO_ANTES_COMMIT');
      if (fallo === 'crash-antes') process.kill(process.pid, 'SIGKILL');
      await commit();
      if (fallo === 'despues') throw Error('ACK_COMMIT_INYECTADO_PERDIDO');
      if (fallo === 'crash-despues') process.kill(process.pid, 'SIGKILL');
    };
    return runner;
  };
  return () => {
    ds.createQueryRunner = original;
  };
}
async function main() {
  const phase = process.argv[2];
  assert(['exercise', 'restart', 'crash-child'].includes(phase));
  C.autorizar('PROBAR_V5_DESCARTABLE');
  const c = C.configuracion();
  const recursos = [];
  const conectar = async () => {
    const r = await C.conectar(c);
    recursos.push(r.ds);
    return r;
  };
  let casoActual = 'inicio';
  const resultados = [];
  const caso = async (nombre, work) => {
    casoActual = nombre;
    const start = Date.now();
    await work();
    resultados.push({ caso: nombre, ok: true, ms: Date.now() - start });
  };
  try {
    const a = await conectar(),
      b = await conectar();
    const {
      ds,
      CheckoutWgFinancieroService: Service,
      CheckoutWgIntento: Intento,
      CheckoutWgPagoRegistro: Registro,
      ErpOutbox: Outbox,
    } = a;
    const servicio = (source, port) => new Service(source, port);
    const estado = async (e) =>
      ds
        .getRepository(Registro)
        .findOneByOrFail({
          external_id: e.externalId,
          conflicto_con: require('typeorm').IsNull(),
        });
    const op = async (row) =>
      ds.getRepository(Outbox).findOneByOrFail({ id: row.outbox_id });
    const counts = async (e) => {
      const [r] = await ds.query(
        'SELECT (SELECT COUNT(*) FROM checkout_wg_pago WHERE external_id=?) pagos, (SELECT COUNT(*) FROM erp_outbox WHERE external_id=?) eventos',
        [e.externalId, e.externalId],
      );
      return { pagos: Number(r.pagos), eventos: Number(r.eventos) };
    };
    const sentinelas = async () => ({
      pedido: C.sha(
        JSON.stringify(await ds.query('SELECT * FROM pedido ORDER BY id')),
      ),
      intento: C.sha(
        JSON.stringify(
          await ds.query(
            "SELECT * FROM checkout_wg_intento WHERE external_id='test-v4-no-tocar'",
          ),
        ),
      ),
      outboxNG: C.sha(
        JSON.stringify(
          await ds.query(
            "SELECT * FROM erp_outbox WHERE erp_camino='NG' ORDER BY id",
          ),
        ),
      ),
    });
    const before = await sentinelas();
    const financiero = async () => ({
      ledger: C.sha(
        JSON.stringify(
          await ds.query('SELECT * FROM checkout_wg_pago ORDER BY id'),
        ),
      ),
      outbox: C.sha(
        JSON.stringify(
          await ds.query(
            "SELECT * FROM erp_outbox WHERE erp_camino='WG' ORDER BY id",
          ),
        ),
      ),
    });
    if (phase === 'crash-child') {
      assert.equal(
        process.platform,
        'linux',
        'Crash real solo en contenedor descartable Linux',
      );
      const e = JSON.parse(process.env.V5_CRASH_EVENT || 'null');
      assert(e && /^test-fin-v5-\d+$/.test(e.externalId));
      assert(['antes', 'despues'].includes(process.argv[3]));
      fallosCommit(ds, ['crash-' + process.argv[3]]);
      await servicio(ds, puerto(e)).registrarVerificado(e);
      throw Error('CRASH_NO_OCURRIO');
    }
    if (phase === 'restart') {
      const file = fs.readFileSync('/evidence/ejercicio.json');
      assert.equal(
        C.sha(file),
        fs
          .readFileSync('/evidence/ejercicio.json.sha256', 'utf8')
          .split(' ')[0],
      );
      const previa = JSON.parse(file);
      assert.equal(previa.manifestSha256, c.manifestSha256);
      assert.equal(previa.uuid, c.uuid);
      assert.equal(
        process.env.V5_REINICIO_MYSQL,
        'CONFIRMADO_CONTENEDOR_DESCARTABLE',
      );
      const [uptime] = await ds.query("SHOW GLOBAL STATUS LIKE 'Uptime'");
      const inicioEstimado = Date.now() - Number(uptime.Value) * 1000;
      assert(
        Number.isFinite(inicioEstimado) &&
          inicioEstimado >= previa.serverObservedAtMs - 1500,
        'No se observa un reinicio posterior al ejercicio',
      );
      assert.deepEqual(
        await financiero(),
        previa.financiero,
        'Se perdio o cambio evidencia financiera tras reinicio',
      );
      const e = previa.replay.evento,
        p = puerto(e);
      const original = await estado(e);
      await caso('replay-otro-proceso-y-mysql-reiniciado', async () => {
        const r = await servicio(ds, p).registrarVerificado(e);
        assert.equal(r.id, original.id);
        assert.equal(r.outboxId, original.outbox_id);
        assert.deepEqual(await counts(e), { pagos: 1, eventos: 1 });
        assert.equal(p.llamadas.length, 0);
      });
      assert.deepEqual(await sentinelas(), previa.sentinelas);
      C.evidencia('reinicio', {
        uuid: c.uuid,
        manifestSha256: c.manifestSha256,
        resultados,
        sentinelasSinCambios: true,
        reinicioMysqlConfirmadoPorOperador: true,
        nuevoInicioEstimado: inicioEstimado,
        financieroConservado: true,
      });
      console.log(
        JSON.stringify({ fase: phase, ok: true, casos: resultados.length }),
      );
      return;
    }
    assert(
      !fs.existsSync('/evidence/ejercicio.json'),
      'No repetir ejercicio ni sobrescribir evidencias',
    );
    const [{ n }] = await ds.query('SELECT COUNT(*) n FROM checkout_wg_pago');
    assert.equal(Number(n), 0, 'Ledger debe estar vacio');
    let sequence = 0;
    async function nuevo(extra = {}) {
      const index = ++sequence;
      assert(index <= 64);
      const id = randomUUID(),
        prep = randomUUID(),
        externalId = 'test-fin-v5-' + index;
      const e = {
        intentoId: id,
        externalId,
        operacionPreparacion: prep,
        operacion: 'test-pago-' + randomUUID(),
        referencia: 'test-ref-' + randomUUID(),
        medio: 'NAVE',
        tarjeta: 'credito',
        importeCentavos: '10001',
        moneda: 'ARS',
        acreditado: true,
        identidadVerificada: true,
        ...extra,
      };
      await ds.manager.save(
        Intento,
        ds.manager.create(Intento, {
          id,
          ambito_hash: C.sha(id + 'ambito'),
          clave_hash: C.sha(id + 'clave'),
          solicitud_hash: C.sha(id + 'solicitud'),
          external_id: e.externalId,
          estado: 'PAGO_PREPARADO',
          solicitud: { medio: 'online', productos: [] },
          cotizacion: {},
          total_centavos: '10001',
          reserva: { venceEnMs: '1' },
          pago: { operacion: prep, referencia: 'test-preparado-' + index },
          error: null,
          creado_ms: '1',
          actualizado_ms: '1',
        }),
      );
      return e;
    }
    const replay = await nuevo();
    await caso('16-avisos-concurrentes-dos-pools-reales', async () => {
      const p = puerto(replay);
      const r = await Promise.all(
        Array.from({ length: 16 }, (_, i) =>
          servicio(i % 2 ? ds : b.ds, p).registrarVerificado(replay),
        ),
      );
      assert.equal(new Set(r.map((x) => x.id)).size, 1);
      assert.deepEqual(await counts(replay), { pagos: 1, eventos: 1 });
      const row = await estado(replay),
        out = await op(row);
      assert.equal(row.intento_id, replay.intentoId);
      assert(row.pedido_id > 0 && row.outbox_id > 0);
      assert.equal(out.pedido_id, row.pedido_id);
      assert.equal(out.payload.cuerpo.importe, '100.01');
    });
    await caso('unique-fk-check-reales', async () => {
      const row = await estado(replay);
      const cambios = [
        { clave_operacion: row.clave_operacion },
        { clave_referencia: row.clave_referencia },
        { outbox_id: row.outbox_id },
        { intento_id: randomUUID() },
        { pedido_id: 999999 },
        { outbox_id: 999999 },
        { importe_centavos: '0' },
        { estado: 'NO_EXISTE' },
      ];
      for (const cambio of cambios) {
        const copy = {
          ...row,
          id: C.sha(randomUUID()),
          clave_operacion: C.sha(randomUUID()),
          clave_referencia: C.sha(randomUUID()),
          outbox_id: null,
          ...cambio,
        };
        await assert.rejects(ds.manager.save(Registro, copy), (error) =>
          [
            'ER_DUP_ENTRY',
            'ER_NO_REFERENCED_ROW_2',
            'ER_CHECK_CONSTRAINT_VIOLATED',
          ].includes(error.code),
        );
      }
      assert.deepEqual(await counts(replay), { pagos: 1, eventos: 1 });
    });
    await caso('rollback-despues-outbox-antes-intento', async () => {
      const e = await nuevo(),
        p = puerto(e);
      const source = {
        transaction: (isolation, work) =>
          ds.transaction(isolation, (manager) => {
            const proxy = new Proxy(manager, {
              get(target, property) {
                if (property === 'save')
                  return async (tipo, value) => {
                    if (tipo === Intento) throw Error('FALLO_NATIVO_TX');
                    return target.save(tipo, value);
                  };
                const value = Reflect.get(target, property);
                return typeof value === 'function' ? value.bind(target) : value;
              },
            });
            return work(proxy);
          }),
      };
      await assert.rejects(
        servicio(source, p).registrarVerificado(e),
        (error) => error.getStatus?.() === 503,
      );
      assert.deepEqual(await counts(e), { pagos: 0, eventos: 0 });
      assert.equal(
        (await ds.getRepository(Intento).findOneByOrFail({ id: e.intentoId }))
          .estado,
        'PAGO_PREPARADO',
      );
      await servicio(ds, p).registrarVerificado(e);
      assert.deepEqual(await counts(e), { pagos: 1, eventos: 1 });
    });
    await caso('timeout-lock-InnoDB-sin-ack-y-reentrega', async () => {
      const e = await nuevo(),
        blocker = b.ds.createQueryRunner();
      await blocker.connect();
      await blocker.startTransaction();
      const restaurar = ds.createQueryRunner.bind(ds);
      const codigos = [];
      ds.createQueryRunner = (...args) => {
        const r = restaurar(...args),
          start = r.startTransaction.bind(r),
          query = r.query.bind(r);
        r.query = async (...x) => {
          try {
            return await query(...x);
          } catch (error) {
            codigos.push(error.code);
            throw error;
          }
        };
        r.startTransaction = async (...x) => {
          await r.query('SET SESSION innodb_lock_wait_timeout=1');
          return start(...x);
        };
        return r;
      };
      try {
        await blocker.query(
          'SELECT id FROM checkout_wg_intento WHERE id=? FOR UPDATE',
          [e.intentoId],
        );
        await assert.rejects(
          servicio(ds, puerto(e)).registrarVerificado(e),
          (error) => error.getStatus?.() === 503,
        );
        assert(
          codigos.includes('ER_LOCK_WAIT_TIMEOUT'),
          'El fallo debe proceder del lock nativo',
        );
        assert.deepEqual(await counts(e), { pagos: 0, eventos: 0 });
      } finally {
        ds.createQueryRunner = restaurar;
        await blocker.rollbackTransaction();
        await blocker.release();
      }
      await servicio(ds, puerto(e)).registrarVerificado(e);
      assert.deepEqual(await counts(e), { pagos: 1, eventos: 1 });
    });
    for (const fallo of ['antes', 'despues'])
      await caso('ack-inyectado-' + fallo + '-commit-real', async () => {
        const e = await nuevo(),
          restore = fallosCommit(ds, [fallo]);
        try {
          await servicio(ds, puerto(e)).registrarVerificado(e);
        } finally {
          restore();
        }
        assert.deepEqual(await counts(e), { pagos: 1, eventos: 1 });
      });
    for (const fallo of ['antes', 'despues'])
      await caso('sigkill-proceso-' + fallo + '-commit', async () => {
        const e = await nuevo();
        const exit = await new Promise((resolve, reject) => {
          const child = spawn(
            process.execPath,
            [__filename, 'crash-child', fallo],
            {
              env: { ...process.env, V5_CRASH_EVENT: JSON.stringify(e) },
              stdio: 'ignore',
            },
          );
          let timedOut = false;
          const timeout = setTimeout(() => {
            timedOut = true;
            child.kill('SIGKILL');
          }, 30000);
          child.once('error', reject);
          child.once('exit', (code, signal) => {
            clearTimeout(timeout);
            resolve({ code, signal, timedOut });
          });
        });
        assert.equal(
          exit.timedOut,
          false,
          'No confundir timeout del runner con crash del caso',
        );
        assert.equal(exit.signal, 'SIGKILL');
        for (let i = 0; i < 20; i++) {
          const n = await counts(e);
          if (fallo === 'despues' ? n.pagos === 1 : n.pagos === 0) break;
          await delay(100);
        }
        assert.deepEqual(
          await counts(e),
          fallo === 'antes'
            ? { pagos: 0, eventos: 0 }
            : { pagos: 1, eventos: 1 },
        );
        await servicio(ds, puerto(e)).registrarVerificado(e);
        assert.deepEqual(await counts(e), { pagos: 1, eventos: 1 });
      });
    await caso(
      'contradiccion-misma-identidad-conserva-dos-evidencias-no-despachables',
      async () => {
        const e = await nuevo(),
          p = puerto(e),
          s = servicio(ds, p);
        await s.registrarVerificado(e);
        await s.registrarVerificado({ ...e, importeCentavos: '10002' });
        await s.registrarVerificado({ ...e, importeCentavos: '10002' });
        const rows = await ds
          .getRepository(Registro)
          .findBy({ external_id: e.externalId });
        assert.equal(rows.length, 2);
        assert(rows.every((r) => r.estado === 'REVISION'));
        await s.despachar(rows[0].id);
        assert.equal(p.llamadas.length, 0);
      },
    );
    await caso(
      'referencia-a-intento-faltante-se-conserva-y-recupera',
      async () => {
        const e = await nuevo(),
          diferido = { ...e, intentoId: randomUUID() };
        const s = servicio(ds, puerto(diferido));
        await s.registrarVerificado(diferido);
        const row = await estado(diferido);
        assert.equal(row.estado, 'REVISION');
        assert.equal(row.intento_id, null);
        // Hace aparecer la referencia ficticia, sin borrar datos ni alterar el
        // registro financiero. El intento original aun no tiene referencias FK.
        await ds.manager.update(
          Intento,
          { id: e.intentoId },
          { id: diferido.intentoId },
        );
        await servicio(b.ds, puerto(diferido)).recuperar(row.id);
        const recuperado = await estado(diferido);
        assert.equal(recuperado.estado, 'PENDIENTE_WG');
        assert.equal(recuperado.intento_id, diferido.intentoId);
        assert.deepEqual(await counts(diferido), { pagos: 1, eventos: 1 });
      },
    );
    await caso('dos-despachadores-una-sola-operacion-en-vuelo', async () => {
      const e = await nuevo(),
        p = puerto(e),
        s = servicio(ds, p);
      await s.registrarVerificado(e);
      const row = await estado(e);
      let resolver, empezar;
      const empezado = new Promise((resolve) => {
        empezar = resolve;
      });
      const enviar = p.enviar;
      p.enviar = async (...args) => {
        await enviar(...args);
        empezar();
        return new Promise((resolve) => {
          resolver = resolve;
        });
      };
      const primero = s.despachar(row.id);
      await empezado;
      try {
        assert.deepEqual(await servicio(b.ds, p).despachar(row.id), {
          adquirido: false,
        });
      } finally {
        resolver(p.respuesta);
      }
      assert.equal((await primero).persistido, true);
      assert.equal(p.llamadas.length, 1);
      await servicio(b.ds, p).despachar(row.id);
      assert.equal(p.llamadas.length, 1);
    });
    const responses = [
      ['423', { status: 423 }, 'PENDIENTE_WG', 'PENDIENTE', 'V5_ENVIAR'],
      [
        '404-guardado',
        { status: 404, cuerpo: { detalle: { pagoGuardado: true } } },
        'GUARDADO_WG',
        'PENDIENTE',
        'V5_VERIFICAR',
      ],
      [
        '422-sin-stock',
        { status: 422, cuerpo: { detalle: { pagadoSinStock: true } } },
        'REVISION',
        'REVISION',
        'V5_VERIFICAR',
      ],
      ['ambiguo', {}, 'INCIERTO_WG', 'PENDIENTE', 'V5_CONCILIAR'],
    ];
    for (const [nombre, respuesta, state, outState, action] of responses)
      await caso(
        'respuesta-mock-' + nombre + '-persistencia-real',
        async () => {
          const e = await nuevo({ fueraDeTermino: true }),
            p = puerto(e);
          p.respuesta = respuesta;
          const s = servicio(ds, p);
          await s.registrarVerificado(e);
          let row = await estado(e);
          await s.despachar(row.id);
          row = await estado(e);
          const out = await op(row);
          assert.equal(row.estado, state);
          assert.equal(out.estado, outState);
          assert.equal(out.accion, action);
          if (nombre === '404-guardado' || nombre === '422-sin-stock')
            assert.equal(row.recibido_wg, true);
          if (outState === 'PENDIENTE') {
            await ds.query(
              'UPDATE erp_outbox SET proximo_intento=UTC_TIMESTAMP()-INTERVAL 2 SECOND WHERE id=?',
              [out.id],
            );
            await servicio(b.ds, p).despachar(row.id);
            assert.equal(
              p.llamadas[1].metodo,
              nombre === '423' ? 'MOCK_ENVIAR' : 'MOCK_CONSULTAR',
            );
          } else {
            await servicio(b.ds, p).despachar(row.id);
            assert.equal(p.llamadas.length, 1);
          }
        },
      );
    await caso(
      'commit-final-fallido-despues-respuesta-y-recuperacion-lease',
      async () => {
        const e = await nuevo(),
          p = puerto(e);
        const plan = [],
          restore = fallosCommit(ds, plan);
        const send = p.enviar;
        p.enviar = async (...args) => {
          const r = await send(...args);
          plan.push('antes', 'antes', 'antes');
          return r;
        };
        try {
          const s = servicio(ds, p);
          await s.registrarVerificado(e);
          const row = await estado(e);
          await assert.rejects(
            s.despachar(row.id),
            (error) => error.getStatus?.() === 503,
          );
          assert.equal((await op(row)).estado, 'PROCESANDO');
          await ds.query(
            'UPDATE erp_outbox SET vence_lease=UTC_TIMESTAMP()-INTERVAL 2 SECOND WHERE id=?',
            [row.outbox_id],
          );
          await servicio(b.ds, p).despachar(row.id);
          assert.equal(
            p.llamadas.filter((x) => x.metodo === 'MOCK_ENVIAR').length,
            1,
          );
          assert.equal(
            p.llamadas.filter((x) => x.metodo === 'MOCK_CONSULTAR').length,
            1,
          );
        } finally {
          restore();
        }
      },
    );
    assert.deepEqual(
      await sentinelas(),
      before,
      'Pedido/NG/V4 ajenos al ensayo cambiaron',
    );
    const integrity = await ds.query(
      "SELECT COUNT(*) n FROM checkout_wg_pago p LEFT JOIN erp_outbox o ON o.id=p.outbox_id LEFT JOIN checkout_wg_intento i ON i.id=p.intento_id WHERE p.outbox_id IS NULL OR o.id IS NULL OR i.id IS NULL OR p.external_id NOT LIKE 'test-%'",
    );
    assert.equal(Number(integrity[0].n), 0);
    C.evidencia('ejercicio', {
      uuid: c.uuid,
      manifestSha256: c.manifestSha256,
      resultados,
      casos: resultados.length,
      replay: { evento: replay },
      sentinelas: before,
      sinHuerfanos: true,
      httpReal: false,
      financiero: await financiero(),
      serverObservedAtMs: Date.now(),
      commitRealConAckPerdidoInyectado: true,
      sigkillProcesoReal: true,
      reinicioMysqlPendiente: true,
    });
    console.log(
      JSON.stringify({
        fase: phase,
        ok: true,
        casos: resultados.length,
        httpReal: false,
      }),
    );
  } catch (error) {
    if (phase !== 'crash-child')
      C.evidencia('fallo-' + phase, {
        caso: casoActual,
        resultados,
        ok: false,
        codigo: /^[A-Z0-9_]{1,80}$/.test(error.code || '')
          ? error.code
          : 'ASERCION_FALLIDA',
      });
    throw error;
  } finally {
    await Promise.allSettled(
      recursos.map((ds) => (ds.isInitialized ? ds.destroy() : undefined)),
    );
  }
}
main().catch((error) => {
  console.error(
    JSON.stringify({
      ok: false,
      codigo: /^[A-Z0-9_]{1,80}$/.test(error.code || '')
        ? error.code
        : 'ENSAYO_FINANCIERO_FALLIDO',
    }),
  );
  process.exitCode = 1;
});
