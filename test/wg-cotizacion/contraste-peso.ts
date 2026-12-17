/**
 * Contrasta el parser de peso neto V3 con una captura WG ya guardada. Sin red.
 *
 *   npx ts-node test/wg-cotizacion/contraste-peso.ts CAPTURA [DETALLE]
 *
 * Por consola salen solo totales. DETALLE (opcional, archivo nuevo, fuera de
 * Git) guarda SKU y descripcion para revisar los casos uno por uno.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolverPesoNeto } from '../../src/erp/checkout-wg-v3/checkout-wg-v3.domain';
import { FILAMENT_CATEGORIES } from '../../src/pricing/discounts';
import { mapearItemCatalogoWg } from '../../src/erp/wg/wg-catalogo.mapper';

const [captura, detalle] = process.argv.slice(2);
if (!captura) throw new Error('Falta la ruta de la captura');
const cuerpo = JSON.parse(readFileSync(captura, 'utf8')) as {
  items?: unknown[];
};
if (!Array.isArray(cuerpo.items)) throw new Error('Captura no conforme');

const MEDIDA =
  /(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)?\s*(?:kgs?|kilos?|kilogramos?|g|grs?|gramos?)(?![\p{L}\p{N}])/giu;
const PATRONES: [string, RegExp][] = [
  ['peso_neto', /\bpeso\s+neto\b/iu],
  ['contenido_neto', /\bcontenido\s+neto\b/iu],
  ['cont_neto', /\bcont\.?\s*neto\b/iu],
  ['neto_solo', /(?<!peso\s+|contenido\s+|cont\.?\s*)\bneto\b/iu],
  ['pack_o_kit', /\b(?:packs?|kits?|combos?|set)\b/iu],
  ['peso_embalado', /embalad[oa]|embalaje|peso\s+bruto/iu],
];

const filas = cuerpo.items.map((valor) => {
  const item = mapearItemCatalogoWg(valor);
  const texto = item.descripcion ?? '';
  const grupo = String(item.campos.grupo.valor ?? '');
  const peso = resolverPesoNeto(
    item.descripcion,
    (FILAMENT_CATEGORIES as readonly string[]).includes(
      grupo.trim().toUpperCase(),
    ),
  );
  const medidas = new Set(
    [...texto.matchAll(MEDIDA)].map(([m]) =>
      m.replace(/\s+/g, '').toLowerCase(),
    ),
  );
  const senales = PATRONES.filter(([, patron]) => patron.test(texto)).map(
    ([nombre]) => nombre,
  );
  if (medidas.size > 1) senales.push('varias_medidas');
  if (peso.estado !== 'determinado' && medidas.size)
    senales.push('peso_sin_rotulo_neto');
  return {
    sku: item.id,
    descripcion: item.descripcion,
    grupo: item.campos.grupo.valor ?? null,
    publicable: item.visible && !item.esPadre && !item.discontinuado,
    resultado: peso.estado === 'determinado' ? 'DETERMINADO' : peso.motivo,
    miligramos:
      peso.estado === 'determinado' ? peso.miligramos.toString() : null,
    fuente: peso.estado === 'determinado' ? peso.fuente : null,
    senales,
  };
});
type Fila = (typeof filas)[number];
const contar = (lista: Fila[], claves: (fila: Fila) => string[]) => {
  const total: Record<string, number> = {};
  for (const fila of lista)
    for (const clave of claves(fila)) total[clave] = (total[clave] ?? 0) + 1;
  return total;
};
const resumir = (lista: Fila[]) => ({
  total: lista.length,
  resultado: contar(lista, ({ resultado }) => [resultado]),
  senales: contar(lista, ({ senales }) => senales),
});
const publicables = filas.filter(({ publicable }) => publicable);
const grupos = [...new Set(publicables.map(({ grupo }) => String(grupo)))];
console.log(
  JSON.stringify(
    {
      todos: resumir(filas),
      publicables: resumir(publicables),
      publicablesPorGrupo: Object.fromEntries(
        grupos.map((grupo) => [
          grupo,
          contar(
            publicables.filter((fila) => String(fila.grupo) === grupo),
            ({ resultado }) => [resultado],
          ),
        ]),
      ),
    },
    null,
    2,
  ),
);
// wx: nunca sobrescribe una evidencia anterior.
if (detalle)
  writeFileSync(detalle, JSON.stringify(filas, null, 2), {
    flag: 'wx',
    mode: 0o600,
  });
