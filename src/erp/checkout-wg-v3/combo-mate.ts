import { MATE_COMBO_DISCOUNTS } from '../../pricing/discounts';
import { decimalUnits, subtotalLineaCentavos } from './checkout-wg-v3.domain';
import type { LineaCotizacionWgV3 } from './checkout-wg-v3.types';

export interface TramoPrecio {
  cantidad: number;
  descuento: string;
  origen: LineaCotizacionWgV3['descuentoOrigen'];
}
export interface RenglonCombo extends TramoPrecio {
  sku: string;
  componente: 'mate' | 'bombilla' | null;
  precioFinal4: bigint;
}

const ESCALONES = [
  { descuento: MATE_COMBO_DISCOUNTS.small.toFixed(2), minimo: 1, maximo: 9 },
  { descuento: MATE_COMBO_DISCOUNTS.bulk.toFixed(2), minimo: 10, maximo: Infinity },
] as const;

/**
 * Combo mate + bombilla por transferencia, con la regla de la tienda: 11,7% de 1 a
 * 9 pares y 23,5% desde 10. Reemplaza al descuento individual o cupon de las
 * unidades apareadas, no se acumula, y solo se aplica si baja el total. Las
 * unidades sobrantes conservan su descuento en un tramo separado.
 */
export function aplicarComboMate(
  renglones: readonly RenglonCombo[],
): TramoPrecio[][] {
  const individual = renglones.map(({ cantidad, descuento, origen }) => [
    { cantidad, descuento, origen },
  ]);
  const unidades = (filas: readonly RenglonCombo[]) =>
    filas.reduce((suma, { cantidad }) => suma + cantidad, 0);
  const total = (reparto: TramoPrecio[][]) =>
    reparto.reduce(
      (suma, tramos, indice) =>
        tramos.reduce(
          (parcial, { cantidad, descuento }) =>
            parcial +
            subtotalLineaCentavos(
              renglones[indice].precioFinal4,
              cantidad,
              descuento,
            ),
          suma,
        ),
      0n,
    );
  const mates = renglones.filter(({ componente }) => componente === 'mate');
  const bombillas = renglones.filter(
    ({ componente }) => componente === 'bombilla',
  );
  const pares = Math.min(unidades(mates), unidades(bombillas));
  let mejor: TramoPrecio[][] = individual;
  let mejorTotal = total(individual);

  for (const { descuento, minimo, maximo } of ESCALONES) {
    const hasta = Math.min(pares, maximo);
    if (hasta < minimo) continue;
    const porAhorro = (filas: RenglonCombo[]) => {
      const ahorro = (fila: RenglonCombo) =>
        fila.precioFinal4 *
        (decimalUnits(descuento, 2, 'combo') -
          decimalUnits(fila.descuento, 2, 'descuento'));
      return [...filas].sort((a, b) => {
        const diferencia = ahorro(b) - ahorro(a);
        if (diferencia !== 0n) return diferencia > 0n ? 1 : -1;
        return a.sku.localeCompare(b.sku);
      });
    };
    const grupos = [porAhorro(mates), porAhorro(bombillas)];
    // El ahorro por par solo cambia al agotarse un SKU: alcanza con esos cortes.
    const cortes = new Set([minimo, hasta]);
    for (const grupo of grupos) {
      let acumulado = 0;
      for (const { cantidad } of grupo) {
        acumulado += cantidad;
        if (acumulado > minimo && acumulado < hasta) cortes.add(acumulado);
      }
    }
    for (const corte of cortes) {
      const apareadas = new Map<RenglonCombo, number>();
      for (const grupo of grupos) {
        let pendientes = corte;
        for (const fila of grupo) {
          const usadas = Math.min(pendientes, fila.cantidad);
          if (usadas) apareadas.set(fila, usadas);
          pendientes -= usadas;
        }
      }
      const candidato = renglones.map((fila, indice): TramoPrecio[] => {
        const usadas = apareadas.get(fila);
        if (!usadas) return individual[indice];
        const combo = { cantidad: usadas, descuento, origen: 'combo' as const };
        return usadas === fila.cantidad
          ? [combo]
          : [
              combo,
              { ...individual[indice][0], cantidad: fila.cantidad - usadas },
            ];
      });
      const importe = total(candidato);
      if (importe < mejorTotal) [mejor, mejorTotal] = [candidato, importe];
    }
  }
  return mejor;
}
