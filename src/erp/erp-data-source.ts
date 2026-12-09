import { DataSource, type ReplicationMode, type QueryRunner } from 'typeorm';
import {
  escriturasErpBloqueadas,
  exigirEscrituraErp,
} from './erp-write-policy';

/** Última barrera para repositorios, SQL directo y servicios internos del ERP. */
export class ErpDataSource extends DataSource {
  createQueryRunner(mode: ReplicationMode = 'master'): QueryRunner {
    const runner = super.createQueryRunner(mode);
    const query = runner.query.bind(runner);
    runner.query = async (
      sql: string,
      parameters?: any[],
      structured?: boolean,
    ) => {
      exigirLecturaErp(sql);
      return query(sql, parameters, structured);
    };
    const stream = runner.stream.bind(runner);
    runner.stream = (...args: Parameters<QueryRunner['stream']>) => {
      exigirLecturaErp(args[0]);
      return stream(...args);
    };
    return runner;
  }
}

export function exigirLecturaErp(sql: string): void {
  if (!escriturasErpBloqueadas()) return;
  // Lista conservadora de las lecturas usadas por TypeORM. No es un parser SQL
  // ni reemplaza permisos SELECT del usuario ERP durante el corte.
  const lectura =
    /^\s*(SELECT|SHOW|DESCRIBE|DESC)\b/i.test(sql) &&
    !/;|\/\*|--|#|\b(INTO|FOR\s+UPDATE|LOCK\s+IN\s+SHARE\s+MODE)\b/i.test(sql);
  const transaccion =
    /^\s*(START TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT typeorm_\d+|RELEASE SAVEPOINT typeorm_\d+|ROLLBACK TO SAVEPOINT typeorm_\d+|SET TRANSACTION ISOLATION LEVEL (READ UNCOMMITTED|READ COMMITTED|REPEATABLE READ|SERIALIZABLE))\s*$/i.test(
      sql,
    );
  if (!lectura && !transaccion) exigirEscrituraErp();
}
