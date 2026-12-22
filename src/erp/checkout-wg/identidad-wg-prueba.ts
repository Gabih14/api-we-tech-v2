/**
 * Identidad WG autorizada para el laboratorio de reservas.
 *
 * Decision operativa del 22/12/2026: tienda-prueba-2 es la credencial de
 * ensayo. Que /yo la devuelva NO prueba que el destino sea WG PRUEBA ni que
 * la credencial no pueda escribir en la base real tras el corte; por eso este
 * control se suma (no reemplaza) al doble flag, al limite de reserva unica,
 * al externalId test- y al destino fijo verificado por el diagnostico.
 */
export const IDENTIDAD_WG_PRUEBA = Object.freeze({
  nombre: 'tienda-prueba-2',
  origen: 'tienda',
  empresa: 'principal',
  permisos: Object.freeze(['catalogo', 'pedidos'] as const),
});

/** Exige coincidencia exacta: un permiso de mas (p. ej. admin) tambien rechaza. */
export function esIdentidadWgPrueba(yo: unknown): boolean {
  if (!yo || typeof yo !== 'object' || Array.isArray(yo)) return false;
  const v = yo as Record<string, unknown>;
  const esperados = IDENTIDAD_WG_PRUEBA.permisos;
  return (
    v.nombre === IDENTIDAD_WG_PRUEBA.nombre &&
    v.origen === IDENTIDAD_WG_PRUEBA.origen &&
    v.empresa === IDENTIDAD_WG_PRUEBA.empresa &&
    Array.isArray(v.permisos) &&
    v.permisos.length === esperados.length &&
    new Set(v.permisos).size === esperados.length &&
    esperados.every((p) => (v.permisos as unknown[]).includes(p))
  );
}
