// E1-2B adds WG as an internal adapter. Checkout routing stays on NG.
export function validateErpConfig(config: Record<string, unknown>) {
  for (const nombre of [
    'TIENDA_MANTENIMIENTO',
    'ERP_SOLO_LECTURA',
    'WG_LECTURAS_ACTIVAS',
    'CHECKOUT_WG_HTTP_ACTIVO',
    'CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS',
  ]) {
    const valor = String(config[nombre] ?? 'false')
      .trim()
      .toLowerCase();
    if (!['true', 'false'].includes(valor))
      throw new Error(`${nombre} debe ser true o false`);
  }
  if (
    flagHttp(config.CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS) &&
    !flagHttp(config.CHECKOUT_WG_HTTP_ACTIVO)
  )
    throw new Error(
      'Las reservas WG de prueba exigen el recorrido HTTP de ensayo',
    );
  if (
    flagHttp(config.CHECKOUT_WG_HTTP_ACTIVO) &&
    (config.APP_ENV !== 'test' || !flagHttp(config.ERP_SOLO_LECTURA))
  ) {
    throw new Error(
      'El recorrido HTTP WG exige APP_ENV=test y ERP_SOLO_LECTURA=true',
    );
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
  if (
    String(config.WG_LECTURAS_ACTIVAS ?? 'false')
      .trim()
      .toLowerCase() === 'true'
  ) {
    if (config.APP_ENV !== 'test') {
      throw new Error('El catalogo WG solo se permite con APP_ENV=test');
    }
    if (
      String(config.ERP_SOLO_LECTURA ?? 'false')
        .trim()
        .toLowerCase() !== 'true'
    ) {
      throw new Error('El catalogo WG de prueba exige ERP_SOLO_LECTURA=true');
    }
    if (
      String(config.WG_DESPACHO_ACTIVO ?? 'false')
        .trim()
        .toLowerCase() !== 'false'
    ) {
      throw new Error(
        'El catalogo WG de prueba exige WG_DESPACHO_ACTIVO=false',
      );
    }
    if (
      !/^[A-Z][A-Z0-9_-]{0,15}$/.test(String(config.WG_CATALOGO_MONEDA ?? ''))
    ) {
      throw new Error(
        'WG_CATALOGO_MONEDA debe indicar el codigo local confirmado por WG',
      );
    }
  }
  return { ...config, WG_API_ACTIVA: false };
}

function flagHttp(valor: unknown): boolean {
  return (
    valor === true ||
    (typeof valor === 'string' && valor.trim().toLowerCase() === 'true')
  );
}
