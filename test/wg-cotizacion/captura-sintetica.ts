/** Datos inventados con la forma del listado WG. No son evidencia comercial. */
const item = (
  id: string,
  descripcion: string,
  precio: string,
  extra: Record<string, unknown> = {},
) => {
  const { moneda = 'PES', alicuota = '21.00', ...resto } = extra;
  return {
    id,
    padre: null,
    descripcion,
    visible: true,
    esPadre: false,
    discontinuado: false,
    disponibleWeb: 100,
    grupo: 'FILAMENTO 3D',
    subgrupo: null,
    familia: null,
    rubro: null,
    grupoWeb: null,
    grupoWebHeredado: false,
    unidad: 'UN',
    barcode: null,
    factorCaja: null,
    usaSeries: false,
    fotos: 0,
    modificado: '2026-12-14 10:00:00',
    precios: {
      MINORISTA: { precio, moneda, ivainc: false, alicuota, vigencia: null },
    },
    ...resto,
  };
};
const repuesto = { grupo: 'REPUESTOS' };

export const capturaSintetica = {
  items: [
    item('TEST-PLA', 'PLA de prueba', '0.0000', { esPadre: true }),
    item('TEST-PLA-ROJO', 'Marca | PLA | 1kg | Prueba | Rojo', '20000.0000', {
      padre: 'TEST-PLA',
    }),
    item('TEST-PLA-NEGRO', 'Marca | PLA | 1kg | Prueba | Negro', '20000.5550', {
      padre: 'TEST-PLA',
    }),
    item('TEST-ABS', 'ABS de prueba. Contenido Neto 1 kg', '18000.0000'),
    item('TEST-SIN-MARCA', 'PLA sin atributos. Peso neto: 1 kg', '17000.0000'),
    item('TEST-HOTEND', 'Hotend de prueba. Cont. Neto 250 g', '19.9900', {
      ...repuesto,
      moneda: 'DOL',
      alicuota: '10.50',
    }),
    item(
      'TEST KIT AGUJAS ',
      'Agujas de prueba. Neto 50 g',
      '3500.0000',
      repuesto,
    ),
    item(
      'TEST-SIN-PESO',
      'Boquilla de prueba | MK8 | 0.8mm',
      '9000.0000',
      repuesto,
    ),
    item('TEST-OCULTO', 'Oculto. Peso neto: 1 kg', '1000.0000', {
      visible: false,
    }),
  ],
};

export const atributosSinteticos: Record<
  string,
  { marca: string | null; material: string | null }
> = {
  'TEST-PLA-ROJO': { marca: 'Grilon3', material: 'PLA' },
  'TEST-PLA-NEGRO': { marca: 'Grilon3', material: 'PLA' },
  'TEST-ABS': { marca: 'Grilon3', material: 'ABS' },
};
