/** Lo unico que se usa de EntityManager. */
type Consultor = { query(sql: string, params?: unknown[]): Promise<unknown> };
import { errorCheckoutWg } from './checkout-wg.errores';

/**
 * Limite de laboratorio: como maximo UN ALTA real por autorizacion.
 *
 * - Deshabilitado por defecto (variable ausente).
 * - El cupo vive en back (`checkout_wg_reserva_lab`, PK = autorizacion) y se
 *   ocupa en la MISMA transaccion que reclama el ALTA: si el intento pasa a
 *   RESERVANDO, el cupo quedo consumido; si la transaccion falla, no.
 * - Replays, consultas y conciliaciones no consumen cupo.
 * - Cualquier duda (tabla ausente, error, respuesta rara) bloquea el ALTA.
 * - No toca pedidos NG, pagos ni la preparacion de pagos.
 */
export const LIMITE_RESERVA_LAB = Symbol('LIMITE_RESERVA_LAB');
export const VARIABLE_LIMITE_RESERVA_LAB =
  'CHECKOUT_WG_RESERVA_UNICA_AUTORIZACION';
export const TABLA_LIMITE_RESERVA_LAB = 'checkout_wg_reserva_lab';

export interface LimiteReservaLab {
  /** Identificador de la autorizacion humana; una reserva por valor. */
  autorizacion: string;
}

const FORMATO = /^lab-[a-z0-9][a-z0-9-]{3,58}$/;

/** null = deshabilitado. Un valor presente pero invalido aborta el arranque. */
export function leerLimiteReservaLab(valor: unknown): LimiteReservaLab | null {
  if (valor === undefined || valor === null || valor === '') return null;
  if (typeof valor !== 'string' || !FORMATO.test(valor))
    throw new Error(
      `${VARIABLE_LIMITE_RESERVA_LAB} debe tener el formato lab-<id> (minusculas, 8-63 caracteres)`,
    );
  return { autorizacion: valor };
}

type FilaCupo = { intento_id?: unknown };
const DUPLICADO = new Set(['ER_DUP_ENTRY']);

const codigoDe = (error: unknown) =>
  (error as { code?: string; driverError?: { code?: string } })?.driverError
    ?.code ?? (error as { code?: string })?.code;

async function leerCupo(
  manager: Consultor,
  limite: LimiteReservaLab,
): Promise<string | null> {
  let filas: unknown;
  try {
    filas = await manager.query(
      `SELECT intento_id FROM ${TABLA_LIMITE_RESERVA_LAB} WHERE autorizacion = ?`,
      [limite.autorizacion],
    );
  } catch {
    throw errorCheckoutWg('RESERVA_LAB_NO_VERIFICABLE');
  }
  if (!Array.isArray(filas) || filas.length > 1)
    throw errorCheckoutWg('RESERVA_LAB_NO_VERIFICABLE');
  if (!filas.length) return null;
  const intentoId = (filas[0] as FilaCupo).intento_id;
  if (typeof intentoId !== 'string' || !/^[a-f0-9-]{36}$/.test(intentoId))
    throw errorCheckoutWg('RESERVA_LAB_NO_VERIFICABLE');
  return intentoId;
}

/** Lectura previa, sin lock: evita llamar a WG (/yo) si el cupo ya es ajeno. */
export async function exigirCupoLibre(
  manager: Consultor,
  limite: LimiteReservaLab,
  intentoId: string,
) {
  const ocupante = await leerCupo(manager, limite);
  if (ocupante !== null && ocupante !== intentoId)
    throw errorCheckoutWg('RESERVA_LAB_LIMITE_ALCANZADO');
}

/**
 * Dentro de la transaccion del reclamo del ALTA. Sin FOR UPDATE: la PK
 * (autorizacion) arbitra la carrera y el usuario de laboratorio solo necesita
 * SELECT e INSERT sobre la tabla (nunca UPDATE ni DELETE: el cupo no se libera).
 */
export async function ocuparCupo(
  manager: Consultor,
  limite: LimiteReservaLab,
  intento: { id: string; external_id: string },
  ahoraMs: number,
) {
  const ocupante = await leerCupo(manager, limite);
  if (ocupante === intento.id) return;
  if (ocupante !== null) throw errorCheckoutWg('RESERVA_LAB_LIMITE_ALCANZADO');
  try {
    await manager.query(
      `INSERT INTO ${TABLA_LIMITE_RESERVA_LAB} (autorizacion, intento_id, external_id, creado_ms) VALUES (?, ?, ?, ?)`,
      [limite.autorizacion, intento.id, intento.external_id, String(ahoraMs)],
    );
  } catch (error) {
    // Otro intento gano la carrera: limite alcanzado. Cualquier otra falla
    // (deadlock, tabla, permisos) no prueba nada: se bloquea igual.
    throw errorCheckoutWg(
      DUPLICADO.has(codigoDe(error) ?? '')
        ? 'RESERVA_LAB_LIMITE_ALCANZADO'
        : 'RESERVA_LAB_NO_VERIFICABLE',
    );
  }
}
