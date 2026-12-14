# V2 - Catalogo WG usable por React (implementacion local, 14/12/2026)

Estado: implementado localmente. Lectura real manual completada; contrato V2 todavia NO aprobado.

Actualizacion operativa del 14/12/2026: el usuario verifico /yo con TLS e identidad
PRUEBA, completo el listado MINORISTA paginado y comprobo su SHA256. Se preparo
una propuesta privada de cohorte, pendiente de aprobacion humana y contraste con
los mapeadores reales NestJS/React. Se observaron identificadores con espacios,
mas de una moneda y factorCaja numerico/nulo; no se normalizaron identificadores
ni se convirtieron monedas. La captura, cohortes, hashes y credenciales permanecen
fuera de Git. No hubo reservas, pagos, consultas MySQL ni activacion WG en NestJS.

El resto de esta guia describe la implementacion y preparacion iniciales.
Durante la implementacion inicial no se ejecutaron GET reales, migraciones, pagos, cambios de flags ni despliegues.
V1 se conserva. No se avanzan direccion/presupuesto V3 ni checkout/reservas.

## Fuentes y contratos efectivos

Con WG_LECTURAS_ACTIVAS=false se conserva el lector NG y sus respuestas, incluido
el catalogo mayorista. Esto es seleccion explicita de fuente, nunca fallback por
fallo WG. Con true solo se admite APP_ENV=test, ERP_SOLO_LECTURA=true,
WG_API_ACTIVA=false y WG_DESPACHO_ACTIVO=false. Se mantienen los bloqueos de compra.
No se modificaron configuraciones privadas.

El camino WG ya no enumera ni completa productos desde ng.leerCatalogo. Usa todos
los SKU del listado completo WG, con snapshot local de 30 segundos, single-flight
por lista, paginas de 200, maximo 50 paginas y sin desde. Fallos, duplicados,
relaciones sin padre verificable, permisos y cache vencida no caen a NG.
La renovacion diaria a las 07:30 tampoco equivale al stock productivo del instante.

- GET /stk-item/catalogo: NG conserva array. WG devuelve
  {fuente:'WG',productos:[...],compraHabilitada:false}, incluso con cero productos.
- GET /stk-item/catalogo/mayorista conserva ClerkAuthGuard y MayoristaGuard.
  En WG agrega fuente/compraHabilitada al wrapper minimumPurchaseKg/products.
  Requiere ademas WG_CATALOGO_MAYORISTA_AUTORIZADO=true en configuracion privada,
  solo despues de autorizacion documental de esa lista. Default cerrado: 503,
  ERR_LISTA_WG_PENDIENTE, sin consultar WG. Esa variable no se configuro aqui.
  Una sesion mayorista aprobada no amplifica los permisos de la llave WG.
- GET /stk-item/atributos/facetas: en WG deriva exclusivamente Grupo Web de los
  campos WG observados con forma admitida. No fabrica Marca/Material/Peso/Color.
- GET /colors: en WG valida el snapshot y devuelve [] mientras no exista contrato
  de color/HEX confirmado. No lee tablas NG ni inventa colores.
- GET /stk-item/:id: ficha minima id/idPadre desde el mismo snapshot WG.
- SEO usa el mismo lector. En WG devuelve [] mientras no haya imagen autorizada;
  no publica fotos inventadas, precios/impuestos inferidos ni productos NG.
  Otros endpoints administrativos NG y la tarifa de envio no se migran en V2.

La aplicacion completa todavia inicializa las dos conexiones TypeORM existentes:
no confundir cero consultas NG en estos lectores con un arranque sin MySQL.
El lector manual de candidatos descrito abajo NO arranca Nest ni usa MySQL.

## Campos y decisiones

Base documental: 20261209 - Gabriel - Prompt para su IA.md, apartado 3.2;
confirmaciones 12/12 y apartado 6 del plan integral. Ningun fixture es evidencia real.

| Campo/documento | Implementacion | Verificacion pendiente |
| --- | --- | --- |
| id, descripcion, padre, esPadre | SKU exacto; agrupa por padre y clasificacion directa; padres no comprables | Padres incluidos, raices null, profundidad y tipos efectivos |
| visible, discontinuado | Ocultos/discontinuados excluidos del DTO publico; lector privado los conserva | Cobertura del listado y reglas de publicacion |
| disponibleWeb | Sin restar colchon ni sumar existencias; se conserva tambien disponibleWebOriginal | Tipo/unidad, fracciones y concordancia de cohorte |
| grupo/subgrupo/familia/rubro | Conservados sin derivarlos del SKU o descripcion | Strings vs referencias, nulos y clasificacion real |
| grupoWeb, grupoWebHeredado | Referencia id/nombre y observacion explicita | Tipo de id, bandera/herencia y alcance |
| unidad/barcode/factorCaja/usaSeries | Observaciones tipadas acotadas; no se usan para inferir peso o cantidades | Formatos y semantica reales |
| precios MINORISTA/MINORISTA CON IVA/MAYORISTA | Strings exactos hasta 4 decimales; minima con bigint; sin conversion de moneda | Listas realmente devueltas y permisos MAYORISTA |
| ivainc/alicuota/vigencia | Se conservan estados/valores admitidos; no se calculan impuestos | Tipos, unidades, IVA y vigencia efectivos |
| fotos | Cantidad observada; NO URL ni BLOB | Uso de activos existentes autorizado o degradacion aceptada |
| modificado | Texto observado, sin usarlo como frescura del stock | Formato y zona horaria |
| peso/material/marca/linea/origen/color/HEX/multicolor/orden | Sin contrato utilizable: null/[] y pendientes; no se deducen | Campo/ruta y ejemplo real confirmado por Federico |

campos/fiscal distinguen ausente, nulo, invalido y valido. Valido significa
representacion aceptada por el adaptador, NO verificacion real ni validez fiscal.
Los tipos desconocidos quedan bloqueados, sin copiar cuerpos arbitrarios.
No se publican MAYORISTA en minorista, campos desconocidos, tokens o datos personales.
Existencia/comprometido/porDeposito y series no sustituyen disponibleWeb.
Codigos alternativos sin formato confirmado no se interpretan como SKU.
No se ejecuta ninguna extraccion/importacion NG ni se alteran los packs aprobados.

React usa un adaptador WG separado de los filtros NG. Conserva IDs y precios
textuales en wgCatalog, utiliza el placeholder ya incluido en la tienda y no
inventa pesos cero, variantes de color, IVA ni descuento del 15%. Los numeros
son solo presentacion; si exceden su precision segura, no se publica esa ficha.
formatPrice, money.ts y CartItem no cambian. Las compras WG siguen bloqueadas en
getPurchaseState y addToCart, incluso con ignoreStock de desarrollo. La UI dice
Producto en validacion, sin presentar ese bloqueo como falta de stock.
El backend tambien mantiene prohibido cualquier checkout en modo catalogo WG.
Un fallo 503 arroja error, no se transforma en un catalogo NG ni en [] exitoso.

## Lectura manual minima, exclusivamente WG PRUEBA

No ejecutar automaticamente. Preparar fuera de Git los archivos existentes CA,
token PRUEBA y confirmacion vigente. No usar backend_prod ni sus credenciales.
La confirmacion mantiene el formato de confirmacion.example.json: sus campos DB
no autorizan conexiones y este comando no las utiliza. Solo PRUEBA y vigencia
maxima de 7 dias, anterior al corte. /yo debe devolver tienda-prueba, tienda,
empresa principal y permiso catalogo. Esa llave existe solo en PRUEBA.

En Alpine, copiar manualmente las versiones revisadas de candidates.cjs y
safety.cjs a ~/wetech-wg/build/scripts/wg-catalogo-prueba/. No es un deploy.
Los siguientes paths son propuestos: ajustar a la ubicacion REAL de los tres
archivos privados existentes antes de ejecutar. No sourcear ni imprimir .env.
Ejecutar cada bloque solo si el anterior termino correctamente.

1. Comprobar archivos y herramientas, sin conexiones:

~~~sh
cd "$HOME/wetech-wg"
TOOLS_DIR="$PWD/build/scripts/wg-catalogo-prueba"
CA_FILE="$PWD/ca-local.crt"
TOKEN_FILE="$PWD/wg-token.txt"
CONFIRM_FILE="$PWD/confirmacion.json"
test -r "$CA_FILE" && test -r "$TOKEN_FILE" && test -r "$CONFIRM_FILE" && test -r "$TOOLS_DIR/candidates.cjs" && test -r "$TOOLS_DIR/safety.cjs"
docker image inspect node:20-alpine --format '{{.Id}}'
~~~

Faltan por confirmar las rutas privadas efectivas y la imagen ya disponible.
No descargarla automaticamente ni copiar secretos a Git. Crear una carpeta NUEVA:

~~~sh
EVIDENCE="$HOME/wetech-wg/evidence/v2-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 -p "$HOME/wetech-wg/evidence"
mkdir -m 700 "$EVIDENCE"
~~~

2. Autorizar/ejecutar manualmente la corrida GET; requiere salida de Docker bridge
a https://192.168.10.50:8443, CA valida y token PRUEBA con catalogo. No usa la red
MySQL interna, host networking, Nest, Clerk ni variables de activacion WG:

~~~sh
docker run --rm --pull=never --network=bridge --read-only --tmpfs /tmp \
  --cpus=1 --memory=256m --cap-drop=ALL --security-opt=no-new-privileges \
  --mount "type=bind,src=$CA_FILE,dst=/run/private/ca-local.crt,readonly" \
  --mount "type=bind,src=$TOKEN_FILE,dst=/run/private/wg-token.txt,readonly" \
  --mount "type=bind,src=$CONFIRM_FILE,dst=/run/private/confirmacion.json,readonly" \
  --mount "type=bind,src=$TOOLS_DIR,dst=/tools,readonly" \
  --mount "type=bind,src=$EVIDENCE,dst=/evidence" \
  node:20-alpine node /tools/candidates.cjs
~~~

Resultado esperado: un mensaje generico de lectura completa, candidatos.json y
candidatos.sha256 privados. No se imprimen tokens ni respuestas. Se ejecuta /yo
PRIMERO; solo tras validar identidad se recorren todas las paginas de
/items?lista=MINORISTA&pagina=N&porPagina=200. Maximo 51 GET, pausa 200 ms, sin
redirecciones, reintentos, otras listas, filtros inventados, POST ni endpoints por SKU.
401/403/429/503, TLS, contrato incompleto o mas de 10.000 items detienen la corrida.
No desactivar controles para continuar: revisar el motivo y acordar limites.

3. Comprobar integridad sin volver a consultar WG:

~~~sh
(cd "$EVIDENCE" && sha256sum -c candidatos.sha256)
~~~

Revisar candidatos.json en un editor privado, sin pegar el cuerpo completo en
logs o Git. fieldShapes registra nombres/tipos, NO valores de campos desconocidos.
Seleccionar 8-10 SKU reales: padre y dos hijos, vendible sin padre, visible sin
stock, oculto/discontinuado; peso/material/multicolor solo si hay evidencia que
los acredite. Aprobar SKU/nombre/familia/peso/caso/evidencia; NO_CONFIRMADO no es cero.
Si aparecen campos de peso/atributos/imagenes, confirmar contrato y ejemplo minimo
saneado antes de mapearlos. No autoriza una extraccion posterior NG.

No correr durante la renovacion de las 07:30; registrar inicio/fin y fecha de copia.
Total constante e IDs unicos NO prueban snapshot transaccional. Si la lectura cruza
renovacion o cambia, descartar su uso para aprobar y repetir manualmente en otra
carpeta durante una ventana estable. Un archivo parcial nunca implica aprobacion.
Se valida UTF-8 estricto; no hay conversion latin1 desde NG. Los hashes acreditan
integridad, no autenticidad de los datos comerciales ni aprobacion funcional.

El verificador integrado verify.cjs necesita la instancia aislada preparada y
sus precondiciones adicionales; no es necesario para esta primera lectura. Su
comparador reconoce ahora el DTO WG. No usar la vieja preparacion de metadatos NG
como autorizacion de exportacion ni lanzar mayorista sin permiso WG independiente.

## Bloqueantes y aceptacion pendiente

1. Primera respuesta real y cohorte explicada, forma de padres/grupos y tipos.
2. Fuente confirmada de peso, material y colores/HEX; sin eso no se promete
   equivalencia de variantes ni tarifas/descuentos por peso en etapas posteriores.
3. Activos fotograficos autorizados o aceptacion explicita de placeholder/SEO vacio.
4. Moneda, IVA, vigencias, precision visual y permiso MAYORISTA con sesion Clerk real.
5. Ensayo integrado Nest-React en aislamiento, caches, cuota compartida y sin NG.
   No basta que las pruebas con mocks pasen. No habilitar compras para validarlo.

Los nueve diagnosticos TypeScript React anteriores al cierre V2 siguen pendientes:
HomePage (4), ProductCard (1), discounts (1), fetchProducts (2) y un parametro sin
uso de CheckoutAdress dejado en V1 (1). No se modifico V1 para corregirlo. Compilacion
Vite en memoria valida el empaquetado; no equivale a TypeScript completamente limpio.

## Verificacion ejecutada y archivos de V2

- Backend completo: 1.006 aprobadas, 43 omitidas en 2 suites nativas; TypeScript aprobado.
- React: 237 aprobadas, incluida compilacion Vite en memoria sin emitir dist ni
  ejecutar prerender/HTTP real. TypeScript no aprobado por los 9 diagnosticos previos.
- Herramientas: 16 aprobadas (lector con transporte simulado y seguridad/comparacion),
  sintaxis candidates.cjs aprobada. Ninguna prueba usa datos comerciales reales.
- Se verifican permisos mayoristas 401/403/200 con Clerk simulado, ausencia de
  fallback NG, cache/paginacion/errores, IDs/padres, importes exactos, datos invalidos,
  carrito NG y bloqueo WG aun con ignoreStock. Al perder acceso mayorista tambien
  se limpia MAYORISTA del nuevo snapshot; no se alteran reglas de productos NG.
- La proyeccion hibrida pura del prototipo queda para compatibilidad de sus pruebas;
  WgCatalogoService ya no la invoca. La fuente efectiva esta verificada con espias NG.

Backend:

- src/erp/wg/wg-catalogo.mapper.ts, wg-catalogo.service.ts, wg-catalogo.spec.ts.
- src/erp/wg/wg-catalogo-publico.ts, wg-catalogo.module.ts, wg-catalogo-v2.spec.ts (nuevos).
- src/stk-item/stk-item.controller.ts, stk-item.module.ts, stk-item.wg-http.spec.ts.
- src/colors/colors.controller.ts, colors.module.ts.
- src/seo/seo.service.ts, seo.module.ts, seo.service.spec.ts.
- src/erp/erp.module.spec.ts (grafo Nest incluye colores y cache compartida).
- scripts/wg-catalogo-prueba/candidates.cjs y candidates.test.cjs (nuevos), safety.cjs y safety.test.cjs.
- Esta guia, plan-integracion-fullstack-wg.md y avisos de vigencia en catalogo-wg-prueba.md,
  validacion-real-catalogo-wg.md y seleccion-cohorte-wg-prueba.md.

React:

- src/utils/wgCatalog.ts y tests/wgCatalog.test.cjs (nuevos).
- src/types.ts, src/services/fetchProducts.ts, src/utils/cartPurchase.ts.
- src/context/CartContext.tsx, src/components/products/ProductCard.tsx, src/pages/ProductPage.tsx.
- src/utils/wholesalePricing.ts (limpieza del nuevo snapshot, sin cambiar autorizacion V1).

No se modificaron en V2 checkout NG, pagos, stock, autenticacion V1, migraciones,
formatPrice ni credenciales. Los cambios locales previos V1 permanecen sin commit.
La evidencia real esta en el entorno privado del usuario. El contraste de contratos sigue pendiente: V2 no se declara aprobada ni se comienza V3.
