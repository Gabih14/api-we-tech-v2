export interface CobroWg {
  medio: 'NAVE' | 'TRANSFERENCIA';
  tarjeta?: 'debito' | 'credito';
  importe: string;
  operacion: string;
  fecha?: string;
}

export function importeACentavos(valor: unknown): number | null {
  if (typeof valor !== 'number' && typeof valor !== 'string') return null;
  const partes = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(valor));
  if (!partes) return null;
  const centavos =
    Number(partes[1]) * 100 + Number((partes[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(centavos) ? centavos : null;
}
