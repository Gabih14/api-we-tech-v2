const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function fail(message) {
  throw new Error(message);
}

const dtoFile = process.env.WG_V2_BACKEND_DTO_FILE;
const frontendRoot = process.env.WG_V2_FRONTEND_ROOT;
if (!dtoFile || !path.isAbsolute(dtoFile) || !frontendRoot || !path.isAbsolute(frontendRoot))
  fail('Faltan rutas privadas absolutas');

const frontendRequire = createRequire(path.join(frontendRoot, 'package.json'));
frontendRequire('sucrase/register/ts');
const { mapWgProducts } = frontendRequire(path.join(frontendRoot, 'src/utils/wgCatalog.ts'));
const { getPurchaseState } = frontendRequire(path.join(frontendRoot, 'src/utils/cartPurchase.ts'));
const dto = JSON.parse(fs.readFileSync(dtoFile, 'utf8'));
if (dto?.fuente !== 'WG' || dto?.compraHabilitada !== false || !Array.isArray(dto.productos))
  fail('DTO Nest WG no conforme');

const products = mapWgProducts(dto.productos, 'placeholder-local');
if (products.length !== 184) fail('Cantidad React inesperada');
if (products.some(product => product.wgCatalog?.compraHabilitada !== false))
  fail('React habilito compra WG');
if (products.some(product => getPurchaseState({
  product,
  items: [],
  selectedColor: null,
  selectedWeight: null,
  quantity: 1,
}).canAddToCart)) fail('Estado de compra WG habilitado');

const cartFile = path.join(frontendRoot, 'src/context/CartContext.tsx');
const source = fs.readFileSync(cartFile, 'utf8');
const start = source.indexOf('const addToCart = useCallback(');
const end = source.indexOf('const removeFromCart', start);
if (start < 0 || end < 0) fail('No se encontro addToCart real');
const snippet = source.slice(start, end).replaceAll('import.meta.env.DEV', 'true');
const { transform } = frontendRequire('sucrase');
const code = transform(snippet, { transforms: ['typescript'] }).code;
let items = [];
const addToCart = vm.runInNewContext(`${code}\naddToCart`, {
  useCallback: fn => fn,
  setItems: fn => { items = fn(items); },
  isFilamentProduct: () => false,
});
for (const product of products) addToCart(product, '', 0, 1, true);
if (items.length !== 0) fail('CartContext acepto productos WG');

console.log(JSON.stringify({
  source: 'WG_V2_NEST_REACT_OFFLINE',
  backendProducts: dto.productos.length,
  backendVariants: dto.productos.reduce((sum, product) => sum + product.variantes.length, 0),
  reactProducts: products.length,
  purchaseEnabled: false,
  cartRowsAfterForcedAdds: items.length,
}));
