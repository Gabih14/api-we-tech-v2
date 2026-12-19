import { aplicarComboMate, type RenglonCombo } from './combo-mate';
import { subtotalLineaCentavos } from './checkout-wg-v3.domain';

const fila = (
  sku: string,
  cantidad: number,
  precio: number,
  descuento = '0.00',
): RenglonCombo => ({
  sku,
  cantidad,
  descuento,
  origen: descuento === '0.00' ? 'ninguno' : 'producto',
  precioFinal4: BigInt(precio) * 10000n,
  componente: sku.startsWith('MATE')
    ? 'mate'
    : sku === 'BOMBILLA'
      ? 'bombilla'
      : null,
});
const resumen = (filas: RenglonCombo[]) =>
  aplicarComboMate(filas).map((tramos) =>
    tramos.map(({ cantidad, descuento }) => [cantidad, descuento]),
  );
const importe = (
  partes: { precioFinal4: bigint; cantidad: number; descuento: string }[],
) =>
  partes.reduce(
    (suma, p) =>
      suma + subtotalLineaCentavos(p.precioFinal4, p.cantidad, p.descuento),
    0n,
  );

describe('combo mate + bombilla', () => {
  it.each([
    [1, '11.70'],
    [9, '11.70'],
    [10, '23.50'],
  ])('%i pares descuentan %s', (pares, descuento) => {
    expect(
      resumen([
        fila('MATE', pares, 10000, pares >= 10 ? '14.30' : '0.00'),
        fila('BOMBILLA', pares, 10000),
      ]),
    ).toEqual([[[pares, descuento]], [[pares, descuento]]]);
  });

  it('separa sobrantes con su descuento y no toca otros productos', () => {
    expect(
      resumen([
        fila('OTRO', 4, 500, '15.00'),
        fila('MATE', 12, 10000, '14.30'),
        fila('BOMBILLA', 10, 10000),
      ]),
    ).toEqual([
      [[4, '15.00']],
      [
        [10, '23.50'],
        [2, '14.30'],
      ],
      [[10, '23.50']],
    ]);
  });

  it('conserva el descuento individual o cupon si conviene mas', () => {
    expect(
      resumen([fila('MATE', 10, 10000, '14.30'), fila('BOMBILLA', 1, 100)]),
    ).toEqual([[[10, '14.30']], [[1, '0.00']]]);
    expect(
      resumen([
        fila('MATE', 10, 10000, '40.00'),
        fila('BOMBILLA', 10, 10000, '40.00'),
      ]),
    ).toEqual([[[10, '40.00']], [[10, '40.00']]]);
  });

  it('alcanza el mejor total posible entre todos los repartos de colores', () => {
    for (const [a, b, c] of [
      [10000, 50000, 8000],
      [50000, 900, 300],
      [700, 700, 9000],
    ])
      for (const [qa, qb, qc] of [
        [5, 5, 3],
        [6, 6, 10],
        [12, 3, 20],
        [8, 9, 14],
      ]) {
        const tier = qa + qb >= 10 ? '14.30' : '0.00';
        const filas = [
          fila('MATE-A', qa, a, tier),
          fila('MATE-B', qb, b, tier),
          fila('BOMBILLA', qc, c),
        ];
        let minimo = importe(filas);
        for (let x = 0; x <= qa; x++)
          for (let y = 0; y <= qb; y++) {
            const pares = x + y;
            if (!pares || pares > qc) continue;
            const usados = [x, y, pares];
            const descuento = pares >= 10 ? '23.50' : '11.70';
            const valor = importe(
              filas.flatMap((f, i) => [
                { ...f, cantidad: usados[i], descuento },
                { ...f, cantidad: f.cantidad - usados[i] },
              ]),
            );
            if (valor < minimo) minimo = valor;
          }
        const elegido = importe(
          aplicarComboMate(filas).flatMap((tramos, i) =>
            tramos.map((t) => ({ ...t, precioFinal4: filas[i].precioFinal4 })),
          ),
        );
        expect(elegido).toBe(minimo);
      }
  });
});
