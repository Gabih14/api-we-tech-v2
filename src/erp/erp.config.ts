// E1-2B adds WG as an internal adapter. Checkout routing stays on NG.
export function validateErpConfig(config: Record<string, unknown>) {
  for (const nombre of ['TIENDA_MANTENIMIENTO', 'ERP_SOLO_LECTURA']) {
    const valor = String(config[nombre] ?? 'false').trim().toLowerCase();
    if (!['true', 'false'].includes(valor)) throw new Error(`${nombre} debe ser true o false`);
  }
  const value = String(config.WG_API_ACTIVA ?? 'false')
    .trim()
    .toLowerCase();
  if (value === 'true') {
    throw new Error(
      'WG_API_ACTIVA=true: no esta implementado el despacho WG desde checkout (E1-2C/D)',
    );
  }
  if (value !== 'false') {
    throw new Error('WG_API_ACTIVA debe ser true o false');
  }
  return { ...config, WG_API_ACTIVA: false };
}
