/**
 * Prueba WgAtributosService con las tablas reales de atributos. Solo SELECT.
 *
 *   npx ts-node -T test/wg-cotizacion/verificar-atributos.ts ACCESO CAPTURA
 *
 * ACCESO es un JSON privado fuera de Git: host, port, user, password, database
 * y hostname (el @@hostname esperado, informado por el DBA). No lee .env. Se
 * detiene antes de leer datos si la cuenta puede hacer algo mas que SELECT sobre
 * las tablas autorizadas. Por consola salen solo totales y pares Marca/Material.
 */
import { readFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { resolverPesoNeto } from '../../src/erp/checkout-wg-v3/checkout-wg-v3.domain';
import { WgAtributosService } from '../../src/erp/wg/wg-atributos.service';
import { mapearItemCatalogoWg } from '../../src/erp/wg/wg-catalogo.mapper';
import {
  FILAMENT_CATEGORIES,
  isEligibleForQuantityDiscountByAttributes,
} from '../../src/pricing/discounts';
import { StkAtributoNodo } from '../../src/stk-item/entities/stk-atributo-nodo.entity';
import { StkAtributo } from '../../src/stk-item/entities/stk-atributo.entity';

const TABLAS = [
  'stk_atributo',
  'stk_atributo_nodo',
  'stk_atributo_color_hex',
  'bas_moneda',
];
const HOST_PRODUCCION = '192.168.10.7';

/** Admite USAGE y SELECT por tabla autorizada; rechaza todo lo demas. */
export function permisosAdmitidos(grants: string[], base: string): boolean {
  let lecturas = 0;
  for (const grant of grants) {
    if (/\bWITH\b/i.test(grant)) return false;
    if (/^GRANT USAGE ON \*\.\* TO /i.test(grant)) continue;
    const permiso = /^GRANT SELECT ON `([^`]+)`\.`([^`]+)` TO /i.exec(grant);
    if (!permiso || permiso[1] !== base || !TABLAS.includes(permiso[2]))
      return false;
    lecturas++;
  }
  return lecturas > 0;
}

async function verificar([rutaAcceso, rutaCaptura]: string[]) {
  if (!rutaAcceso || !rutaCaptura) throw new Error('Faltan ACCESO y CAPTURA');
  const acceso = JSON.parse(readFileSync(rutaAcceso, 'utf8')) as Record<
    'host' | 'user' | 'password' | 'database' | 'hostname',
    string
  > & { port?: number; produccionAutorizada?: boolean };
  if (!acceso.hostname) throw new Error('Falta el hostname esperado');
  if (acceso.host === HOST_PRODUCCION && acceso.produccionAutorizada !== true)
    throw new Error('Es el servidor de produccion y falta su autorizacion');
  const { items } = JSON.parse(readFileSync(rutaCaptura, 'utf8')) as {
    items: unknown[];
  };
  const filamentos = items.map(mapearItemCatalogoWg).filter(
    (item) =>
      item.visible &&
      !item.esPadre &&
      !item.discontinuado &&
      (FILAMENT_CATEGORIES as readonly string[]).includes(
        String(item.campos.grupo.valor ?? '')
          .trim()
          .toUpperCase(),
      ),
  );
  const fuente = new DataSource({
    type: 'mysql',
    host: acceso.host,
    port: acceso.port ?? 3306,
    username: acceso.user,
    password: acceso.password,
    database: acceso.database,
    entities: [StkAtributo, StkAtributoNodo],
    synchronize: false,
    migrationsRun: false,
    logging: false,
    extra: { connectionLimit: 1 },
  });
  await fuente.initialize();
  try {
    const [servidor] = await fuente.query<{ hostname: string }[]>(
      'SELECT @@hostname AS hostname',
    );
    if (servidor.hostname !== acceso.hostname)
      throw new Error('El servidor no es el esperado');
    const grants = (
      await fuente.query<Record<string, string>[]>('SHOW GRANTS')
    ).map((fila) => Object.values(fila)[0]);
    if (!permisosAdmitidos(grants, acceso.database))
      throw new Error('La cuenta no es SELECT exclusiva de atributos');

    const identidades = await new WgAtributosService(
      fuente.getRepository(StkAtributoNodo),
    ).leerIdentidades(
      filamentos.map(({ id, padre }) => ({ id, idPadre: padre })),
    );
    const pares: Record<string, number> = {};
    const sinResolver: string[] = [];
    let elegibles = 0;
    for (const item of filamentos) {
      const { marca, material } = identidades.get(item.id)!;
      if (!marca || !material) {
        sinResolver.push(item.id);
        continue;
      }
      const peso = resolverPesoNeto(item.descripcion, true);
      const elegible = isEligibleForQuantityDiscountByAttributes(
        { category: 'FILAMENTO 3D', marca, material },
        peso.estado === 'determinado' ? Number(peso.miligramos) / 1e6 : 0,
      );
      if (elegible) elegibles++;
      const par = `${marca} | ${material}`;
      pares[par] = (pares[par] ?? 0) + 1;
    }
    console.log(
      JSON.stringify(
        {
          filamentos: filamentos.length,
          resueltos: filamentos.length - sinResolver.length,
          elegiblesPorCantidad: elegibles,
          sinResolver,
          pares,
        },
        null,
        2,
      ),
    );
  } finally {
    await fuente.destroy();
  }
}

if (require.main === module)
  verificar(process.argv.slice(2)).catch((error: Error & { code?: string }) => {
    // Los errores del driver pueden incluir usuario y host.
    console.error(`FALLO: ${error.code ?? error.message}`);
    process.exitCode = 1;
  });
