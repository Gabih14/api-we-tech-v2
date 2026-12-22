import type { DataSource } from 'typeorm';
import type { CheckoutWgIntento } from '../checkout-wg-intento.entity';

/**
 * Sustituto en memoria de la conexion `back`: transacciones serializadas, rollback,
 * UNIQUE de clave y externalId, y JSON sin orden de claves como MySQL. No prueba
 * locks ni aislamiento reales.
 */
export function fuenteEnMemoria() {
  let rows = new Map<string, CheckoutWgIntento>();
  let pedidos: {
    id: number;
    external_id: string;
    total_wg_centavos: string;
    consumidor_hash: string;
  }[] = [];
  let cupos: {
    autorizacion: string;
    intento_id: string;
    external_id: string;
  }[] = [];
  let cola: Promise<unknown> = Promise.resolve();
  const estado = {
    fallarGuardado: 0,
    perderAckDespuesCommit: 0,
    /** Simula que la tabla del limite de laboratorio no existe. */
    sinTablaLab: false,
  };
  const transaction = (work: (m: unknown) => Promise<unknown>) => {
    const run = async () => {
      const copia = structuredClone(rows);
      const copiaPedidos = structuredClone(pedidos);
      const copiaCupos = structuredClone(cupos);
      const buscar = (where: object) =>
        structuredClone(
          [...copia.values()].find((r) =>
            Object.entries(where).every(([k, v]) => r[k] === v),
          ) ?? null,
        );
      const result = await work({
        query: (sql: string, args: unknown[] = []) => {
          if (sql.includes('checkout_wg_reserva_lab')) {
            if (estado.sinTablaLab)
              return Promise.reject(
                Object.assign(Error('no table'), { code: 'ER_NO_SUCH_TABLE' }),
              );
            if (sql.startsWith('SELECT'))
              return Promise.resolve(
                copiaCupos
                  .filter((c) => c.autorizacion === args[0])
                  .map((c) => ({ intento_id: c.intento_id })),
              );
            if (
              copiaCupos.some(
                (c) => c.autorizacion === args[0] || c.intento_id === args[1],
              )
            )
              return Promise.reject(
                Object.assign(Error('dup'), { code: 'ER_DUP_ENTRY' }),
              );
            copiaCupos.push({
              autorizacion: String(args[0]),
              intento_id: String(args[1]),
              external_id: String(args[2]),
            });
            return Promise.resolve({ affectedRows: 1 });
          }
          if (sql.startsWith('SELECT id FROM pedido'))
            return Promise.resolve(
              copiaPedidos.filter((p) => p.external_id === args[0]),
            );
          if (sql.startsWith('INSERT INTO pedido')) {
            const id = copiaPedidos.length + 1;
            copiaPedidos.push({
              id,
              external_id: String(args[0]),
              consumidor_hash: String(args[1]),
              total_wg_centavos: String(args[5]),
            });
            return Promise.resolve({ insertId: id });
          }
          return Promise.resolve([{ ahora: String(Date.now()) }]);
        },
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
          copia.set(data.id, JSON.parse(JSON.stringify(data)));
          return Promise.resolve(data);
        },
      });
      rows = copia;
      pedidos = copiaPedidos;
      cupos = copiaCupos;
      if (
        estado.perderAckDespuesCommit &&
        --estado.perderAckDespuesCommit === 0
      )
        throw Error('ACK de commit perdido');
      return result;
    };
    const next = cola.then(run, run);
    cola = next.catch(() => undefined);
    return next;
  };
  return {
    back: { transaction } as unknown as DataSource,
    estado,
    rows: () => [...rows.values()],
    pedidos: () => structuredClone(pedidos),
    cupos: () => structuredClone(cupos),
  };
}
