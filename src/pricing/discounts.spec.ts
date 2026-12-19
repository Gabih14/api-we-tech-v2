import {
  calculateDiscountedPrice,
  calculateDiscountedPriceForProduct,
  calculateSavings,
  calculateSavingsForProduct,
  getDiscountForQuantity,
  getDiscountForQuantityForProduct,
  getDiscountPercentage,
  getDiscountPercentageForProduct,
  getNextDiscountLevel,
  getNextDiscountLevelForProduct,
  isDiscountAppliedForProduct,
  isEligibleForQuantityDiscount,
  isEligibleForQuantityDiscountByAttributes,
  normalizeProductBrandForQuantityDiscount,
  parseProductWeightFromDescription,
  shouldApplyDiscount,
  COMPLEMENT_CATEGORY,
  getComplementDiscountPercentage,
  getComplementPresentation,
  hasComplementDifferentialDiscount,
  getMateComboComponent,
} from './discounts';

describe('complementos', () => {
  it.each(['BLANCO', 'NEGRO', 'AZUL', 'ROJO'])(
    'aplica 6,38%% fijo al lapiz 3D %s sin depender de atributos ni padre',
    (color) => {
      const item = { id: `HB-LAPIZ3D-${color}`, grupo: COMPLEMENT_CATEGORY };
      expect(hasComplementDifferentialDiscount(item)).toBe(true);
      for (const cantidad of [1, 9, 10, 50]) {
        expect(getComplementDiscountPercentage(item, cantidad)).toBe(6.38);
      }
      expect(
        getComplementDiscountPercentage({ ...item, grupo: 'OTROS' }, 1),
      ).toBe(0);
      expect(
        getComplementDiscountPercentage(
          { ...item, id: 'HB-LAPIZ3DX-BLANCO' },
          1,
        ),
      ).toBe(0);
    },
  );

  it.each([
    ['VASO-ALUM-500ML', 7.4],
    ['VASO-ALUM-600ML', 9.1],
    ['VASO-ALUM-1L', 5.4],
    ['MATE-ALUM-140', 9.1],
    ['INS-MATE-BLAN', 14.3],
    ['INS-MATE-NEGR', 14.3],
    ['INS-TAZA-NEGR', 12.5],
    ['INS-VASO-MILK', 20],
  ])('conserva porcentajes decimales de %s', (id, porcentaje) => {
    const item = { id, grupo: COMPLEMENT_CATEGORY };
    for (const quantity of [1, 5, 9]) {
      expect(getComplementDiscountPercentage(item, quantity)).toBe(0);
    }
    expect(getComplementDiscountPercentage(item, 10)).toBe(porcentaje);
    expect(getComplementDiscountPercentage(item, 11)).toBe(porcentaje);
    expect(
      getComplementDiscountPercentage({ ...item, grupo: 'OTROS' }, 10),
    ).toBe(0);
  });

  it('agrupa por presentacion y no descuenta fuera de la tabla', () => {
    const item = (id: string, idPadre?: string) => ({
      id,
      idPadre,
      grupo: COMPLEMENT_CATEGORY,
    });
    expect(getComplementPresentation(item('INS-MATE-BLAN'))).toBe(
      getComplementPresentation(item('INS-MATE-NEGR')),
    );
    expect(
      getComplementPresentation(item('INS-TAZA-BLAN', 'INS-TAZA-GENE')),
    ).toBe('INS-TAZA-GENE');
    expect(
      getComplementPresentation(item('VASO-ALUM-500ML', 'VASO-ALUM-GENE')),
    ).toBe('VASO-ALUM-500ML');
    expect(getComplementDiscountPercentage(item('ADH-CIANO-M100'), 100)).toBe(0);
    expect(hasComplementDifferentialDiscount(item('INS-MATE-BLAN'))).toBe(true);
    expect(hasComplementDifferentialDiscount(item('ADH-CIANO-M100'))).toBe(
      false,
    );
    expect(getMateComboComponent(item('INS-VASO-MILK'))).toBeNull();
    expect(getMateComboComponent(item('INS-MATE-BLAN'))).toBe('mate');
    expect(getMateComboComponent(item('INS-BOMB-NEGR'))).toBe('bombilla');
  });
});

describe('pricing discounts', () => {
  const eligibleFilament = {
    id: '3N-PLA-1KG-NEGR',
    category: 'FILAMENTOS',
  };
  const nonEligibleFilament = {
    id: 'OTRA-MARCA',
    category: 'FILAMENTOS',
  };
  const nonFilament = {
    id: 'IMP-1',
    category: 'IMPRESORAS',
  };

  it.each([
    [1, 0.15, '15%', 85],
    [5, 0.17, '17%', 83],
    [10, 0.2, '20%', 80],
    [50, 0.22, '22%', 78],
  ])(
    'aplica descuento por cantidad a filamento elegible 1kg para qty %s',
    (quantity, rate, percentage, discountedPrice) => {
      expect(
        isEligibleForQuantityDiscount(eligibleFilament, 1),
      ).toBeTruthy();
      expect(getDiscountForQuantityForProduct(eligibleFilament, quantity)).toBe(
        rate,
      );
      expect(
        getDiscountPercentageForProduct(eligibleFilament, quantity, 1),
      ).toBe(percentage);
      expect(
        calculateDiscountedPriceForProduct(
          eligibleFilament,
          100,
          quantity,
          1,
        ),
      ).toBe(discountedPrice);
    },
  );

  it('aplica siempre descuento base a filamento no elegible por peso o marca', () => {
    expect(
      calculateDiscountedPriceForProduct(eligibleFilament, 100, 50, 0.5),
    ).toBe(85);
    expect(getDiscountPercentageForProduct(eligibleFilament, 50, 0.5)).toBe(
      '15%',
    );
    expect(
      calculateDiscountedPriceForProduct(nonEligibleFilament, 100, 50, 1),
    ).toBe(85);
    expect(getDiscountPercentageForProduct(nonEligibleFilament, 50, 1)).toBe(
      '15%',
    );
    expect(calculateSavingsForProduct(nonEligibleFilament, 100, 2, 1)).toBe(30);
  });

  it('incluye GST3D PLA+ de 1kg en el descuento por cantidad', () => {
    expect(
      isEligibleForQuantityDiscountByAttributes(
        { category: 'FILAMENTO 3D', marca: 'GST3D', material: 'PLA+' },
        1,
      ),
    ).toBe(true);
  });

  it.each(['3N-PLA', '3N-PLA-1KG-NEGR', '3N-PLA-1KG-BLAN'])(
    'considera elegibles los ids con prefijo configurado: %s',
    (id) => {
      expect(
        isEligibleForQuantityDiscount({ id, category: 'FILAMENTOS' }, 1),
      ).toBe(true);
    },
  );

  it.each([
    ['G3-PLA1-1KG-NEGR', 'G3-PLA'],
    ['G3-PLA2-1KG-AMFL', 'G3-PLA'],
    ['3N-PLA-1KG-NEGR', '3N-PLA'],
    ['G3-BOUT-1KG-ROJO', 'G3-BOUT'],
  ])('normaliza la marca para descuento por cantidad: %s', (id, brand) => {
    expect(normalizeProductBrandForQuantityDiscount(id)).toBe(brand);
  });

  it('considera elegibles variantes numeradas de la misma marca configurada', () => {
    expect(
      isEligibleForQuantityDiscount(
        { id: 'G3-PLA1-1KG-NEGR', category: 'FILAMENTOS' },
        1,
      ),
    ).toBe(true);
    expect(
      isEligibleForQuantityDiscount(
        { id: 'G3-PLA2-1KG-AMFL', category: 'FILAMENTOS' },
        1,
      ),
    ).toBe(true);
  });

  it('no marca como elegible un id que solo comparte texto sin separador', () => {
    expect(
      isEligibleForQuantityDiscount(
        { id: '3N-PLASTIC-1KG-NEGR', category: 'FILAMENTOS' },
        1,
      ),
    ).toBe(false);
    expect(
      isEligibleForQuantityDiscount(
        { id: 'G3-PLAFAKE-1KG-NEGR', category: 'FILAMENTOS' },
        1,
      ),
    ).toBe(false);
  });

  it('no aplica descuento a productos que no son filamento', () => {
    expect(shouldApplyDiscount(nonFilament)).toBe(false);
    expect(calculateDiscountedPriceForProduct(nonFilament, 100.49, 10, 1)).toBe(
      100,
    );
    expect(getDiscountPercentageForProduct(nonFilament, 10, 1)).toBe('0%');
    expect(calculateSavingsForProduct(nonFilament, 100, 10, 1)).toBe(0);
  });

  it('devuelve el siguiente tier correcto solo para productos elegibles', () => {
    expect(getNextDiscountLevelForProduct(eligibleFilament, 1, 1)).toEqual({
      quantity: 5,
      discount: '17%',
    });
    expect(getNextDiscountLevelForProduct(eligibleFilament, 5, 1)).toEqual({
      quantity: 10,
      discount: '20%',
    });
    expect(getNextDiscountLevelForProduct(eligibleFilament, 10, 1)).toEqual({
      quantity: 50,
      discount: '22%',
    });
    expect(getNextDiscountLevelForProduct(eligibleFilament, 50, 1)).toBeNull();
    expect(getNextDiscountLevelForProduct(nonEligibleFilament, 1, 1)).toBeNull();
  });

  it('mantiene funciones legacy', () => {
    expect(getDiscountForQuantity(1)).toBe(0.15);
    expect(getDiscountForQuantity(5)).toBe(0.17);
    expect(getDiscountForQuantity(10)).toBe(0.2);
    expect(getDiscountForQuantity(50)).toBe(0.22);
    expect(calculateDiscountedPrice(100, 10)).toBe(80);
    expect(getDiscountPercentage(50)).toBe('22%');
    expect(calculateSavings(100, 2)).toBe(30);
    expect(getNextDiscountLevel(1)).toEqual({
      quantity: 5,
      discount: '17%',
    });
    expect(getNextDiscountLevel(50)).toBeNull();
  });

  it('expone compatibilidad de descuento aplicado por producto', () => {
    expect(isDiscountAppliedForProduct(eligibleFilament, 1)).toBe(true);
    expect(isDiscountAppliedForProduct(nonFilament, 1)).toBe(false);
  });

  it.each([
    ['Filamento PLA 1kg negro', 1],
    ['Filamento PLA 1 kg negro', 1],
    ['Filamento PLA 1,0kg negro', 1],
    ['Filamento PLA 1000g negro', 1],
    ['Filamento PLA 1000 gr negro', 1],
    ['Filamento PLA 500g negro', 0.5],
    ['Filamento PLA negro', undefined],
  ])('parsea peso desde descripcion: %s', (description, expected) => {
    expect(parseProductWeightFromDescription(description)).toBe(expected);
  });
});
