// E1-1 only supports NG. Validate before Nest initializes connections or cron.
export function validateErpConfig(config: Record<string, unknown>) {
  const value = String(config.WG_API_ACTIVA ?? 'false')
    .trim()
    .toLowerCase();
  if (value === 'true') {
    throw new Error(
      'WG_API_ACTIVA=true: el adaptador WG no esta implementado (E1-2)',
    );
  }
  if (value !== 'false') {
    throw new Error('WG_API_ACTIVA debe ser true o false');
  }
  return { ...config, WG_API_ACTIVA: false };
}
