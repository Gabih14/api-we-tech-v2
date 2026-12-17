# Diff de cierre offline V2 - 14/12/2026

Base: backend `dev` en `c271d31233555b196cdb1fe568e32b35ebbfbe66`.

Este documento registra los cambios locales realizados para contrastar la captura
real de WG PRUEBA y corregir el contrato de catalogo. No incluye evidencia privada,
hashes comerciales, credenciales, deploy, migraciones ni cambios de V3.

## Resumen

- Los SKU con espacios perifericos pasan a conservarse exactamente, sin `trim`.
- `factorCaja` acepta enteros seguros positivos o `null`, sin intervenir en calculos.
- Se agregaron pruebas para ambas condiciones.
- Se documento la preservacion privada, el contraste offline y los gates pendientes.
- Validaciones: backend 1.008 aprobadas y 43 omitidas; frontend 237 aprobadas;
  herramientas 16 aprobadas; Nest build y React `tsc --noEmit` aprobados.

## Diff unificado

```diff
diff --git a/docs/catalogo-wg-v2.md b/docs/catalogo-wg-v2.md
index 4d0ca00..63fce24 100644
--- a/docs/catalogo-wg-v2.md
+++ b/docs/catalogo-wg-v2.md
@@ -1,15 +1,42 @@
 # V2 - Catalogo WG usable por React (implementacion local, 14/12/2026)
 
-Estado: implementado localmente. Lectura real manual completada; contrato V2 todavia NO aprobado.
+Estado: implementado localmente. Lectura real y contraste offline completados; contrato V2 todavia NO aprobado.
 
 Actualizacion operativa del 14/12/2026: el usuario verifico /yo con TLS e identidad
 PRUEBA, completo el listado MINORISTA paginado y comprobo su SHA256. Se preparo
-una propuesta privada de cohorte, pendiente de aprobacion humana y contraste con
-los mapeadores reales NestJS/React. Se observaron identificadores con espacios,
-mas de una moneda y factorCaja numerico/nulo; no se normalizaron identificadores
-ni se convirtieron monedas. La captura, cohortes, hashes y credenciales permanecen
+una propuesta privada de cohorte, pendiente de aprobacion humana. El contraste
+offline con los mapeadores reales NestJS/React se completo sobre la captura
+persistida. Se observaron identificadores con espacios, mas de una moneda y
+factorCaja numerico/nulo; los identificadores se conservan exactos, sin trim, y
+no se convierten monedas. La captura, cohortes, hashes y credenciales permanecen
 fuera de Git. No hubo reservas, pagos, consultas MySQL ni activacion WG en NestJS.
 
+## Cierre operativo offline del 14/12/2026
+
+- La evidencia temporal se copio a almacenamiento privado persistente bajo
+  `/home/wetech/wetech-wg/evidence/`, con directorios `700` y archivos privados.
+  Origen y copia coincidieron archivo por archivo; el temporal se conserva como
+  segunda copia hasta completar la aprobacion. Los SHA256 de captura, cohorte e
+  informe agregado verificaron correctamente. No se registran aqui sus valores.
+- La captura contiene 1.447 items, sin IDs duplicados. El mapper anterior aceptaba
+  1.444 y rechazaba solamente tres IDs con espacios perifericos. El mapper corregido
+  acepta los 1.447 y conserva esos IDs exactamente; no normaliza ni cambia referencias.
+- `factorCaja` fue numero entero seguro y positivo en 983 items, y null en 464.
+  Se acepta esa representacion numerica como observacion tipada, sin usarla para
+  cantidades, peso, packs o checkout. Los null permanecen distinguidos.
+- El recorrido offline corregido NestJS -> DTO publico -> adaptador React completo
+  440 productos backend, 1.022 variantes y 184 productos visuales, sin errores de
+  relaciones. Es una comprobacion privada sin red; no sustituye el ensayo integrado
+  de servidor, cache, auth y navegador.
+- La cohorte propuesta contiene 10 SKU y dos padres de contexto; todos pertenecen
+  exactamente a la captura y su hash interno coincide. Sigue con cero aprobaciones
+  humanas. No se incluyen los identificadores comerciales en Git.
+- Se observaron monedas PES y DOL. Solo PES se proyecto con la configuracion V2 de
+  prueba; DOL se conserva textual y no se convierte ni se publica como PES.
+- Pruebas posteriores a la correccion: backend 1.008 aprobadas y 43 omitidas;
+  frontend 237 aprobadas; herramientas 16 aprobadas. Nest compila y React aprueba
+  `tsc --noEmit`; los nueve diagnosticos TypeScript registrados antes ya no se reproducen.
+
 El resto de esta guia describe la implementacion y preparacion iniciales.
 Durante la implementacion inicial no se ejecutaron GET reales, migraciones, pagos, cambios de flags ni despliegues.
 V1 se conserva. No se avanzan direccion/presupuesto V3 ni checkout/reservas.
@@ -56,12 +83,12 @@ confirmaciones 12/12 y apartado 6 del plan integral. Ningun fixture es evidencia
 
 | Campo/documento | Implementacion | Verificacion pendiente |
 | --- | --- | --- |
-| id, descripcion, padre, esPadre | SKU exacto; agrupa por padre y clasificacion directa; padres no comprables | Padres incluidos, raices null, profundidad y tipos efectivos |
+| id, descripcion, padre, esPadre | SKU exacto, incluidos espacios observados; no hace trim; agrupa por padre y clasificacion directa; padres no comprables | Aceptacion humana de los SKU de cohorte y confirmacion de que WG mantendra su identidad exacta |
 | visible, discontinuado | Ocultos/discontinuados excluidos del DTO publico; lector privado los conserva | Cobertura del listado y reglas de publicacion |
 | disponibleWeb | Sin restar colchon ni sumar existencias; se conserva tambien disponibleWebOriginal | Tipo/unidad, fracciones y concordancia de cohorte |
 | grupo/subgrupo/familia/rubro | Conservados sin derivarlos del SKU o descripcion | Strings vs referencias, nulos y clasificacion real |
 | grupoWeb, grupoWebHeredado | Referencia id/nombre y observacion explicita | Tipo de id, bandera/herencia y alcance |
-| unidad/barcode/factorCaja/usaSeries | Observaciones tipadas acotadas; no se usan para inferir peso o cantidades | Formatos y semantica reales |
+| unidad/barcode/factorCaja/usaSeries | Observaciones tipadas acotadas; factorCaja admite entero seguro positivo o null; no se usa para inferir peso o cantidades | Semantica comercial de factorCaja si alguna etapa futura pretende usarlo |
 | precios MINORISTA/MINORISTA CON IVA/MAYORISTA | Strings exactos hasta 4 decimales; minima con bigint; sin conversion de moneda | Listas realmente devueltas y permisos MAYORISTA |
 | ivainc/alicuota/vigencia | Se conservan estados/valores admitidos; no se calculan impuestos | Tipos, unidades, IVA y vigencia efectivos |
 | fotos | Cantidad observada; NO URL ni BLOB | Uso de activos existentes autorizado o degradacion aceptada |
@@ -173,24 +200,20 @@ como autorizacion de exportacion ni lanzar mayorista sin permiso WG independient
 
 ## Bloqueantes y aceptacion pendiente
 
-1. Primera respuesta real y cohorte explicada, forma de padres/grupos y tipos.
-2. Fuente confirmada de peso, material y colores/HEX; sin eso no se promete
+1. Aprobacion humana de los 10 SKU y dos padres de contexto de la cohorte privada.
+2. Respuesta de Federico para los cuatro faltantes registrados: `peso`, `material`,
+   `color_HEX` e `imagenes_URL`; sin eso no se promete
    equivalencia de variantes ni tarifas/descuentos por peso en etapas posteriores.
 3. Activos fotograficos autorizados o aceptacion explicita de placeholder/SEO vacio.
 4. Moneda, IVA, vigencias, precision visual y permiso MAYORISTA con sesion Clerk real.
 5. Ensayo integrado Nest-React en aislamiento, caches, cuota compartida y sin NG.
    No basta que las pruebas con mocks pasen. No habilitar compras para validarlo.
 
-Los nueve diagnosticos TypeScript React anteriores al cierre V2 siguen pendientes:
-HomePage (4), ProductCard (1), discounts (1), fetchProducts (2) y un parametro sin
-uso de CheckoutAdress dejado en V1 (1). No se modifico V1 para corregirlo. Compilacion
-Vite en memoria valida el empaquetado; no equivale a TypeScript completamente limpio.
-
 ## Verificacion ejecutada y archivos de V2
 
-- Backend completo: 1.006 aprobadas, 43 omitidas en 2 suites nativas; TypeScript aprobado.
+- Backend completo: 1.008 aprobadas, 43 omitidas en 2 suites nativas; TypeScript aprobado.
 - React: 237 aprobadas, incluida compilacion Vite en memoria sin emitir dist ni
-  ejecutar prerender/HTTP real. TypeScript no aprobado por los 9 diagnosticos previos.
+  ejecutar prerender/HTTP real; `tsc --noEmit` aprobado.
 - Herramientas: 16 aprobadas (lector con transporte simulado y seguridad/comparacion),
   sintaxis candidates.cjs aprobada. Ninguna prueba usa datos comerciales reales.
 - Se verifican permisos mayoristas 401/403/200 con Clerk simulado, ausencia de
@@ -221,4 +244,6 @@ React:
 
 No se modificaron en V2 checkout NG, pagos, stock, autenticacion V1, migraciones,
 formatPrice ni credenciales. Los cambios locales previos V1 permanecen sin commit.
-La evidencia real esta en el entorno privado del usuario. El contraste de contratos sigue pendiente: V2 no se declara aprobada ni se comienza V3.
+La evidencia real y el informe agregado estan en el entorno privado del usuario.
+El contraste offline de contratos esta completo; quedan los bloqueantes de aceptacion
+enumerados arriba. V2 no se declara aprobada ni se comienza V3.
diff --git a/src/erp/wg/wg-catalogo-v2.spec.ts b/src/erp/wg/wg-catalogo-v2.spec.ts
index c6ef8c8..d691d4c 100644
--- a/src/erp/wg/wg-catalogo-v2.spec.ts
+++ b/src/erp/wg/wg-catalogo-v2.spec.ts
@@ -85,6 +85,18 @@ describe('V2: catalogo comercial WG sin NG', () => {
     expect(v.comercialWg.campos.subgrupo).toEqual({ estado: 'invalido' });
     expect(v.comercialWg.campos.familia).toEqual({ estado: 'ausente' });
   });
+  it('conserva el SKU exacto con espacios perifericos sin normalizarlo', () => {
+    const item = mapearItemCatalogoWg(raw({ id: ' TEST-SKU ' }));
+    expect(item.id).toBe(' TEST-SKU ');
+  });
+  it('acepta factorCaja entero positivo observado sin inferir cantidades', () => {
+    const numeric = mapearItemCatalogoWg(raw({ factorCaja: 12 }));
+    const nullable = mapearItemCatalogoWg(raw({ factorCaja: null }));
+    const invalid = mapearItemCatalogoWg(raw({ factorCaja: 0 }));
+    expect(numeric.campos.factorCaja).toEqual({ estado: 'valido', valor: 12 });
+    expect(nullable.campos.factorCaja).toEqual({ estado: 'nulo' });
+    expect(invalid.campos.factorCaja).toEqual({ estado: 'invalido' });
+  });
   it('agrupa solo por padre real y clasificacion, nunca por prefijos o descripcion', () => {
     const rows = project(
       raw({
diff --git a/src/erp/wg/wg-catalogo.mapper.ts b/src/erp/wg/wg-catalogo.mapper.ts
index 9fe32a9..32ac9ee 100644
--- a/src/erp/wg/wg-catalogo.mapper.ts
+++ b/src/erp/wg/wg-catalogo.mapper.ts
@@ -49,7 +49,6 @@ export function mapearItemCatalogoWg(valor: unknown): ItemCatalogoWg {
     !precios ||
     typeof item.id !== 'string' ||
     !item.id.trim() ||
-    item.id !== item.id.trim() ||
     item.id.length > 256 ||
     !(
       item.padre === null ||
@@ -247,6 +246,10 @@ export function observar(obj: Record<string, unknown>, key: string): CampoWg {
       value >= 0
       ? { estado: 'valido', valor: value }
       : { estado: 'invalido' };
+  if (key === 'factorCaja' && typeof value === 'number')
+    return Number.isSafeInteger(value) && value > 0
+      ? { estado: 'valido', valor: value }
+      : { estado: 'invalido' };
   if (key === 'ivainc' || key === 'grupoWebHeredado' || key === 'usaSeries')
     return typeof value === 'boolean'
       ? { estado: 'valido', valor: value }
```

## Estado posterior

V2 sigue sin aprobacion funcional. Faltan la aprobacion humana de la cohorte,
las respuestas sobre `peso`, `material`, `color_HEX` e `imagenes_URL`, y el ensayo
integrado NestJS-React en navegador. No se inicio V3.
