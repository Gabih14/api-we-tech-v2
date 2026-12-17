import { ServiceUnavailableException } from '@nestjs/common';

export function mantenimientoCompras(): boolean {
  return flag('TIENDA_MANTENIMIENTO');
}

export function escriturasErpBloqueadas(): boolean {
  return (
    mantenimientoCompras() || flag('ERP_SOLO_LECTURA') || flag('WG_API_ACTIVA')
  );
}

function flag(nombre: string): boolean {
  const valor = String(process.env[nombre] ?? 'false')
    .trim()
    .toLowerCase();
  // Fuera del arranque validado, una configuración desconocida falla cerrada.
  return valor !== 'false';
}

export function exigirEscrituraErp(): void {
  if (escriturasErpBloqueadas()) {
    throw new ServiceUnavailableException({
      code: 'ERR_ERP_SOLO_LECTURA',
      message: 'El sistema de gestión está en modo de solo lectura.',
      retryable: false,
    });
  }
}

export function exigirComprasHabilitadas(): void {
  if (flag('WG_LECTURAS_ACTIVAS')) {
    throw new ServiceUnavailableException({
      code: 'ERR_CATALOGO_WG_SOLO_LECTURA',
      message: 'Catalogo WG de prueba: las compras no estan habilitadas.',
      retryable: false,
    });
  }
  if (mantenimientoCompras()) {
    throw new ServiceUnavailableException({
      code: 'ERR_TIENDA_MANTENIMIENTO',
      message:
        'Estamos en mantenimiento. Volvemos en 2027, recargados y con muchas mejoras. ¡Feliz año!',
      retryable: false,
    });
  }
  // D1 todavía no conecta las altas WG: no aceptar compras que requieran NG bloqueado.
  exigirEscrituraErp();
}
