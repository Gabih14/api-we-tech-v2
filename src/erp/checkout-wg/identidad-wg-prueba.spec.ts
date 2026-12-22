import {
  IDENTIDAD_WG_PRUEBA,
  esIdentidadWgPrueba,
} from './identidad-wg-prueba';

const valida = {
  nombre: 'tienda-prueba-2',
  permisos: ['catalogo', 'pedidos'],
  origen: 'tienda',
  empresa: 'principal',
};

describe('identidad WG autorizada para laboratorio', () => {
  it('acepta exactamente la respuesta /yo verificada el 22/12/2026', () => {
    expect(esIdentidadWgPrueba(valida)).toBe(true);
    expect(
      esIdentidadWgPrueba({ ...valida, permisos: ['pedidos', 'catalogo'] }),
    ).toBe(true);
  });

  it.each([
    ['identidad anterior', { ...valida, nombre: 'tienda-prueba' }],
    ['identidad real', { ...valida, nombre: 'tienda' }],
    ['nombre con espacios', { ...valida, nombre: 'tienda-prueba-2 ' }],
    ['origen distinto', { ...valida, origen: 'gestion' }],
    ['empresa distinta', { ...valida, empresa: 'sucursal' }],
    ['sin empresa', { ...valida, empresa: undefined }],
    ['falta catalogo', { ...valida, permisos: ['pedidos'] }],
    ['falta pedidos', { ...valida, permisos: ['catalogo'] }],
    [
      'permiso extra',
      { ...valida, permisos: ['catalogo', 'pedidos', 'admin'] },
    ],
    ['permiso duplicado', { ...valida, permisos: ['pedidos', 'pedidos'] }],
    ['permisos no lista', { ...valida, permisos: 'catalogo,pedidos' }],
    ['null', null],
    ['lista', [valida]],
    ['texto', 'tienda-prueba-2'],
  ])('rechaza %s', (_caso, yo) => {
    expect(esIdentidadWgPrueba(yo)).toBe(false);
  });

  it('la constante no se puede alterar en tiempo de ejecucion', () => {
    expect(Object.isFrozen(IDENTIDAD_WG_PRUEBA)).toBe(true);
    expect(Object.isFrozen(IDENTIDAD_WG_PRUEBA.permisos)).toBe(true);
  });
});
