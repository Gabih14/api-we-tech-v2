/**
 * Origenes CORS y de tienda.
 *
 * Normal: lista historica + FRONTEND_URL/ALLOWED_ORIGINS (sin cambios).
 * Laboratorio WG (APP_ENV=test y CHECKOUT_WG_HTTP_ACTIVO=true): SOLO los
 * origenes configurados, todos de loopback; ni la tienda publica ni la red
 * local. Una configuracion vacia o ajena hace fallar el arranque.
 */
type Lector = (clave: string) => string | undefined;

export const ORIGENES_HISTORICOS = Object.freeze([
  'https://shop.wetech.ar',
  'http://localhost:3000',
  'http://localhost:4173',
  'http://localhost:5173',
  'http://192.168.10.12:5173',
]);

const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1):[1-9][0-9]{0,4}$/;

export function esLaboratorioWg(leer: Lector): boolean {
  // Misma lectura amplia que validateErpConfig: ante la duda, modo restringido.
  return (
    leer('APP_ENV') === 'test' &&
    leer('CHECKOUT_WG_HTTP_ACTIVO')?.trim().toLowerCase() === 'true'
  );
}

export function origenesConfigurados(leer: Lector): string[] {
  return [leer('FRONTEND_URL'), leer('ALLOWED_ORIGINS')]
    .flatMap((v) => v?.split(',') ?? [])
    .map((o) => o.trim())
    .filter(Boolean);
}

/** Lanza si el laboratorio no tiene origenes, o alguno no es loopback http. */
export function origenesLaboratorio(leer: Lector): string[] {
  const propios = Array.from(new Set(origenesConfigurados(leer)));
  const ajenos = propios.filter((o) => !LOOPBACK.test(o));
  if (!propios.length || ajenos.length)
    throw new Error(
      'Laboratorio WG: FRONTEND_URL/ALLOWED_ORIGINS deben ser solo origenes http de loopback (localhost o 127.0.0.1 con puerto)',
    );
  return propios;
}

/** Origenes para app.enableCors. */
export function origenesCors(leer: Lector): string[] {
  if (esLaboratorioWg(leer)) return origenesLaboratorio(leer);
  return Array.from(
    new Set([...ORIGENES_HISTORICOS, ...origenesConfigurados(leer)]),
  );
}

/** Origenes que aceptan las rutas de tienda con cookie. */
export function origenesTienda(leer: Lector): Set<string> {
  if (esLaboratorioWg(leer)) return new Set(origenesLaboratorio(leer));
  const test = leer('APP_ENV') === 'test';
  return new Set([
    'https://shop.wetech.ar',
    ...origenesConfigurados(leer),
    ...(test ? ['http://localhost:5173', 'http://localhost:4173'] : []),
  ]);
}
