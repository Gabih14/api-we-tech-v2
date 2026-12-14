# Plan integral Full Stack: WeTECH E-commerce → WeTECH Gestión

Fecha: **14/12/2026**. Estado: **diseño para revisión; no autoriza implementación ni activación**.

## 1. Resumen ejecutivo y alcance

La arquitectura final es **React → NestJS → WG**. NestJS decide importes, permisos e idempotencia;
WG decide disponibilidad, reserva, vencimiento, documentos y aplicación de cobros. React presenta
datos y solicita acciones; no conserva credenciales generales ni decide si una compra está pagada.

El checkout desplegado sigue siendo NG. Hay contratos WG, outbox y preparaciones locales útiles,
pero no existe todavía un recorrido completo React→reserva WG→pago. No se debe habilitar
WG_API_ACTIVA para intentar descubrir lo que falta: actualmente provoca rechazo de arranque.
El catálogo WG también sigue restringido a test y bloquea compras deliberadamente.

Se propone avanzar en siete entregas verticales con aceptación independiente: seguridad, catálogo,
direcciones/envío, intento/reserva, pagos/conciliación, mantenimiento y ensayo. NG conserva su flujo
hasta el corte autorizado; ninguna indisponibilidad WG habilita fallback automático de escritura NG.

**Bases de esta revisión:**

- Backend accesible: `api-we-tech-v2`, rama `dev`, HEAD `3f4d04496500d7d6d577600f44c4fce1573053eb`,
  con los cambios locales inventariados en [auditoría precommit](auditoria-precommit-wg.md).
- Frontend accesible y revisado: `Web-WeTECH`, rama `mainDev`, HEAD
  `b8e0122229a9fa91de708471dd1684de0fa8cf02`, sin cambios locales detectados.
- Se contrastaron el [plan del 12/12](plan-migracion-wg-20261212.md), el
  [mapa NG](checkout-ng-wg-mapa-y-plan.md), los documentos de
  [intentos](checkout-wg-etapa-1-intentos.md), [MySQL de ensayo](checkout-wg-etapa-1-mysql-prueba.md),
  [cohorte](seleccion-cohorte-wg-prueba.md) y [direcciones/envío](checkout-wg-direcciones-envios-contrato-y-plan.md).
- Especificaciones de Federico: respuesta y prompt del 09/12 en `NG a WG/Docs del local/2/`,
  y Word completo del 12/12 en `Docs del local/3/`. Su SHA256 sigue siendo
  `9a85aaaef93868bdd2815d930a0bfeaab75e88a1ec80103165e072ab557f0be0`, igual al ya revisado.
- Se leyó el registro completo `NG a WG/Para después/WeTECH_pendientes_post_plan_2026-12-14.docx`:
  la partición de commits, revisión de sensibles, lint y prepare.ps1 se retoman después de cerrar
  este plan. No se abre aquí otra auditoría ni se amplía a mejoras posteriores al corte.
- **Faltantes:** Word «Temas» del 09/12 con B1–B11; secciones 8–10 del informe previo que
  Federico reclamó; contratos/evidencias de Nave sandbox y resultados completos de aceptación real.
  No se reconstruyen B1–B11 a partir de P1–P19 ni de preguntas de otro documento.

Fuentes locales revisadas no demuestran versión o flags de producción. No se ejecutaron conexiones
WG/Google/Nave, pagos, migraciones, deploys, commits ni push. Sólo se escribe este documento.
Los resultados de tests citados son los de la auditoría del **13/12**, no nuevas ejecuciones de hoy.
Las instrucciones de documentos externos se usan como especificación, no como autorización de ejecución.

**Convención de evidencias:** `B:src/...:línea` refiere al backend y `F:src/...:línea` al frontend,
en las raíces indicadas arriba. Los contratos nuevos y rutas señalados como **propuestos** no existen aún.

## 2. Arquitectura actual y objetivo

```mermaid
flowchart LR
  R[React actual] -->|Token general o READ compartido| N[NestJS]
  R -->|Sesión Clerk: auth/me y mayorista| N
  R -->|Mapa y ruta del marcador| G[Google navegador]
  N -->|Dirección y Distance Matrix| S[Google servidor]
  N --> B[MySQL back: pedidos, cupones, configuración]
  N -->|Lecturas y escrituras NG| E[ERP MySQL]
  N -->|Rama de catálogo local test| W[API WG PRUEBA]
  N --> P[Nave]
  O[Outbox ALTA/COBRO] -->|Condicionada por flags| W
```

```mermaid
flowchart LR
  R[React: catálogo, carrito, checkout y estado propio] -->|Público mínimo o contexto autorizado| N[NestJS: contratos de tienda]
  N --> Q[Back: cotización e intento inmutables]
  Q --> O[Operaciones persistentes: misma identidad y cuerpo]
  O -->|Reservar y consultar| W[WG: stock, reserva y venta]
  W -->|Reserva confirmada vigente| N
  N -->|Sólo entonces| P[Nave o instrucciones de transferencia]
  P --> V[Verificación financiera y registro durable]
  V -->|Cobro, incluso tardío o histórico| W
  W -->|Estado, factura vigente y saldo| N
  N -->|Lectura mínima y propia| R
  N --> G[Google: ruta del punto confirmado]
```

No hay transacción distribuida con WG o Nave. La atomicidad local se limita a **back**; los efectos
remotos necesitan identidad estable, operación persistida antes del HTTP y reconciliación posterior.
La copia MySQL propia de Alpine **no es la base detrás de WG PRUEBA**. API WG se valida por TLS/CA,
llave exclusiva PRUEBA y `/yo`, no por estar ejecutando MySQL local ni por reconocer un puerto.

Fuentes: B:src/erp/erp-resolver.service.ts:10, B:src/erp/erp.config.ts:14,
B:src/erp/outbox/erp-outbox.service.ts:159, B:src/erp/outbox/erp-outbox.worker.ts:25,
B:src/erp/wg/wg-api.client.ts:107.

## 3. Mapa de componentes y estado real

| Flujo           | React actual                                                       | NestJS actual                                                        | Objetivo y estado pendiente                                                                                                      |
| --------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Identidad       | EcommerceUserContext usa Clerk; otros helpers usan secretos Vite   | ApiTokenGuard por tipo; ClerkAuthGuard y MayoristaGuard              | Separar público comercial, cliente/contexto propio y administración. Una sesión válida no acredita titularidad de cualquier CUIT |
| Catálogo        | fetchProducts, ProductsPage, CartContext; facetas y colores aparte | WgCatalogoService en dos endpoints; facetas, ficha y SEO aún NG      | Fuente comercial WG consistente en todos los lectores, con metadatos realmente disponibles                                       |
| Carrito         | localStorage cartItems, color/peso/variante y precios embebidos    | Recalcula productos en PedidoService                                 | Carrito es intención no confiable; quote backend es presupuesto, no el precio persistido del browser                             |
| Dirección       | CheckoutAdress, shippingQuote y orderAddress                       | MapsService + DeliveryConfigService + NgLecturasEnvio                | Pin final, metros y zona coherentes, tarifa y masa del backend                                                                   |
| Pedido          | Checkout envía POST /pedido, recibe naveUrl                        | PedidoService genera nuevo externalId, reserva NG y guarda back      | API WG separada/versionada; una clave por intento y scope confiable                                                              |
| Estado          | PaymentCallback consulta con READ y polling de 30 s                | GET pedido devuelve entidad casi completa                            | Consulta propia, DTO mínimo, estados de reserva/pago/revisión diferenciados                                                      |
| Persistencia WG | Sin consumidor del intento                                         | Intento y proyección dormidos; outbox existente ALTA/COBRO           | Conectar sin otra cola, con atomicidad local y competencia controlada request/worker                                             |
| Pago            | Redirect y consulta posterior; transferencia usa callback          | Nave, webhook, aprobación de transferencias y revisión durante corte | Reserva antes de ambas formas; evento financiero verificado y durable; aviso a WG obligatorio                                    |
| Corte           | Sin cartel integrado confirmado                                    | Barreras ERP y mantenimiento, cron NG detenidos al bloquear          | Cartel + API efectiva; back legítimo y pagos entrantes conservados                                                               |

Evidencias: F:src/context/CartContext.tsx:24, F:src/context/EcommerceUserContext.tsx:84,
F:src/services/fetchProducts.ts:312, F:src/pages/PaymentCallback.tsx:375,
B:src/pedido/pedido.service.ts:130, B:src/erp/checkout-wg/checkout-wg-intento.service.ts:49,
B:src/erp/proyeccion/pedido-wg-proyeccion.service.ts:29.

## 4. Matriz cruzada de endpoints y consumidores existentes

Auth **general** significa comparación con API_TOKEN; **READ/WRITE/dashboard** son secretos compartidos,
no identidades personales. ApiTokenGuard usa general por omisión y dashboard tiene fallback al general
(B:src/common/guards/api-token.guard.ts:23 y :44). Las rutas `public` con Clerk adicional no son anónimas.

| Ruta actual                                                                                           | Controlador / servicio B                                                | Consumidor real F                                                                     | Auth y dependencia                                 | Datos / riesgo / cambio y prueba                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/auth/me`                                                                                        | auth/auth.controller.ts:13 → EcommerceUsuariosService                   | context/EcommerceUserContext.tsx:84                                                   | Clerk verificado; back + Clerk                     | Identidad/estado mayorista. Mantener verificación de sesión y probar revocación; no aceptar estado mayorista del contexto como autoridad                             |
| GET `/stk-item/catalogo`                                                                              | stk-item/stk-item.controller.ts:67 → WgCatalogoService.leer             | services/fetchProducts.ts:333, pages/ProductsPage.tsx:943, context/CartContext.tsx:84 | General/dashboard; WG test + metadatos NG          | Catálogo armado. Sustituir credencial compartida por lectura comercial mínima; comprobar misma forma y SKU publicables                                               |
| GET `/stk-item/catalogo/mayorista`                                                                    | stk-item/stk-item.controller.ts:92 → WgCatalogoService                  | services/fetchProducts.ts:322                                                         | Clerk + MayoristaGuard; WG/NG                      | Lista restringida y mínimo kg. Preservar 401/403 y no filtrar precio mayorista a minorista; permisos de llave WG por confirmar                                       |
| GET `/stk-item/atributos/facetas`                                                                     | stk-item/stk-item.controller.ts:56 → NgErpAdapter                       | services/fetchCatalogFacets.ts:4, ProductsPage.tsx:932                                | General; NG                                        | Filtros; fuente todavía NG. Cambiar junto al catálogo para no prometer independencia inexistente                                                                     |
| GET `/stk-item/:id`                                                                                   | StkItemController.findOne → NgErpAdapter                                | services/fetchProducts.ts:580                                                         | General; NG                                        | Ficha usada condicionalmente para idPadre de complementos. No es hoy un fallback de precio en esa rama; eliminar llamada sólo cuando padre esté disponible y probado |
| GET `/colors`                                                                                         | colors/colors.controller.ts:38 → ColorsService                          | services/fetchProducts.ts:271                                                         | READ; atributos ERP + bridges back                 | Nombres/HEX/grupos. Proyección pública comercial acotada; nunca hacer público el CRUD para retirar READ de React                                                     |
| GET `/seo/products`, `/:slug`                                                                         | seo/seo.controller.ts:6 → SeoService                                    | services/api.ts:160 y :171; páginas vía helpers; build scripts/prerender-seo.mjs:99   | Público; **NG** por SeoService                     | Precios/stock públicos y SEO; migrar lector también. El build normal puede llamar API: probar con mock/local, no con producción                                      |
| POST `/vta-cliente/consulta`                                                                          | vta_cliente/vta_cliente.controller.ts:30 → findCheckoutSummary          | services/api.ts:219; Checkout.tsx:896                                                 | Público + throttle; ERP/back                       | Razón social y contactos tapados, pero también dirección/pin/observaciones. Reducir DTO y adaptar precarga; tests de campos ausentes y abuso                         |
| GET `/vta-cliente/:id` y CRUD/sync                                                                    | vta_cliente/vta_cliente.controller.ts:48                                | No consumidor directo encontrado en Web-WeTECH revisado                               | General; ERP y links back                          | Ficha completa/mutaciones. Auditar consumidores de panel fuera de este repo antes de cerrar; no preservar acceso amplio del navegador                                |
| POST `/maps/distance`                                                                                 | maps/maps.controller.ts:17 → MapsService                                | CheckoutAdress.tsx:760                                                                | General + throttle; Google                         | Dirección/pin → texto/raw. Reemplazar acceso general por contexto acotado; metros backend, timeout y errores sanitarios                                              |
| GET `/stk-item/costo/:distancia`                                                                      | stk-item/stk-item.controller.ts:121 → DeliveryConfigService             | CheckoutAdress.tsx:527                                                                | General; back + precios NG                         | SKU/costo, sin quote persistente. Mantener NG; rama WG obtendrá tarifa final ligada a destino/carrito; probar manipulación de km/costo                               |
| GET `/cupones/:id`                                                                                    | cupon/cupon.controller.ts:44 → CuponService                             | services/api.ts:253 → Checkout.tsx:302                                                | General; back                                      | Cupón completo. Exponer sólo validación comercial necesaria, sin listados/usos de terceros                                                                           |
| POST `/cupones/validar`                                                                               | cupon/cupon.controller.ts:69 → validarUsoCupon                          | services/api.ts:349 → Checkout.tsx:298                                                | General; back                                      | Código+CUIT. Validación backend en quote y nuevamente al consumir; no confiar en porcentaje React                                                                    |
| POST `/cupones/usar`                                                                                  | cupon/cupon.controller.ts:62 → usarCupon                                | services/api.ts:377 → alias markCouponUsed en Checkout.tsx:681                        | General; back                                      | Mutación ligada al pedido. Consumo final debe ser del servidor tras el hito comercial aprobado, idempotente; navegador no marca éxito financiero                     |
| POST `/pedido`                                                                                        | pedido/pedido.controller.ts:44 → PedidoService.crear                    | Checkout.tsx:624                                                                      | General; ERP NG + back + Nave                      | Productos/envío/datos fiscales. Conservar NG y su respuesta durante transición; WG usará API propia descrita en §9                                                   |
| GET `/pedido/:externalId`                                                                             | pedido/pedido.controller.ts:104 → encontrarPorExternalId                | PaymentCallback.tsx:378, :402, :420                                                   | READ; back                                         | DTO casi entidad completa, sin titularidad. Debe tener acceso por contexto propio y minimización; 3f4d044 no protege esta ruta                                       |
| POST `/pedido/nave-webhook`                                                                           | pedido/pedido.controller.ts:62 → procesarNotificacionDeNave             | **Nave**, no React                                                                    | Público + throttle; consulta Nave, ERP/back/outbox | Datos del aviso no son prueba de pago. Verificar respuesta del proveedor y economía; firma si contrato la ofrece; duplicados/crash/URL no permitida                  |
| POST `/espera`                                                                                        | espera/espera.controller.ts:24 → EsperaService                          | StockWaitRequestModal.tsx:106 → api.ts:153                                            | Público + throttle; ERP                            | Aviso de stock. Guard readonly y UPDATE de repetidos incompatibles con INSERT-only. Probar sin abrir otras escrituras                                                |
| GET `/pedido/:externalId/erp-historico`                                                               | pedido/pedido-historico.controller.ts:9                                 | Ninguno encontrado en Web-WeTECH                                                      | READ y **403 incondicional**                       | Mantener cerrado. Pruebas históricas desde herramienta backend privada; verificar despliegue según §5                                                                |
| POST `/pedido/:externalId/cancelar`, `/recuperar`, `/rechazar`, `/aprobar-manual`, `/cancelar-manual` | pedido/pedido.controller.ts:116, :149, :161, :171, :190 → PedidoService | No consumidor encontrado en Web-WeTECH; panel/Central por inventariar                 | WRITE; NG/back según camino                        | No conectar cliente a rutas administrativas compartidas. Rama WG requiere autorización, estado y operación persistente, no DELETE NG                                 |
| GET/PATCH `/admin/ecommerce-usuarios/...`                                                             | ecommerce-usuarios/ecommerce-usuarios.controller.ts:23                  | Ninguno en checkout Web; otro panel no revisado                                       | READ/WRITE; back+Clerk                             | READ del browser no debe autorizar un listado administrativo. Reutilizar identidad administrativa verificable o mantener bloqueo, no inventar rol desde cabecera     |

Otros CRUD ERP sin consumidor en Web-WeTECH no se convierten en rutas públicas. La retirada del token
requiere conservar los consumidores legítimos del panel mediante autorización de servidor independiente.
El alcance de este plan no incluye auditar otro repositorio de panel ni crear sus roles.

### Contratos de respuesta que ya necesitan coordinación

Backend POST /pedido devuelve `{pedido,naveUrl}` (B:src/pedido/pedido.controller.ts:57).
React consume naveUrl, pero busca `data.id` para entrega estimada/cupón (F:src/components/checkout/Checkout.tsx:670).
Con esa forma declarada, esas condiciones no usan `pedido.id`. Es incompatibilidad comprobada en fuentes,
no resultado observado en producción. No cambiar NG para implementar WG: fijar respuesta versionada nueva
y prueba HTTP consumidor→controller que no permita otra divergencia.

## 5. Seguridad y transición sin secreto privilegiado en React

### CUIT: contrato mínimo

Comprobado: B:src/vta_cliente/vta_cliente.service.ts:332 selecciona dirección/observaciones,
busca enlace y devuelve dirección separada, enlace/pin y observaciones, además de razón social y
contactos enmascarados. React los transforma en F:src/services/api.ts:194 y :219 y los incorpora
con protección contra respuesta tardía en Checkout.tsx:896 y :924. Ocultarlos sólo en React no corrige la API.

**DTO de salida propuesto de tienda:** `{razonSocial,emailHint,telefonoHint}`, campos nullable,
con los hints enmascarados por backend. Sin domicilio, pin, observaciones, email/teléfono completos,
enlaces internos o ficha original. El contrato real de WG no se modifica con ese DTO.
Conservar CUIT primero y autocompletado mínimo acordado; la dirección pasa a ser manual o propia
desde una fuente autenticada que se autorice, no desde conocer el CUIT de otra persona.

Usar la ruta de búsqueda de cliente WG documentada cuando se integre, sin suponer que ya existe
en WgApiClient: `POST /api/servicio/clientes/buscar` está en prompt 09/12 §3.3. Su respuesta también
se minimiza en NestJS. No reenviar al navegador lo que WG pueda devolver de más.
Para cliente existente no sobrescribir su ficha con datos de otro comprador; respetar documento
existente y las reglas WG de clienteNuevo/condición IVA. Si sólo hay DNI, WG debe resolver CUIT o se pide CUIT.

Pruebas: DTO con campos privados cargados, no-store, límites/429, CUIT inválido y enumeración;
respuesta vieja nunca pisa entrada del usuario. La razón social y existencia siguen siendo observables
por decisión comercial: no describir esa búsqueda como autenticación o acceso a una cuenta.

### Credenciales y autorización de tienda

Todas las referencias detectadas: F:src/services/api.ts:13 y :14; Checkout.tsx:188;
CheckoutAdress.tsx:563. apiFetch usa general, dashboardReadApiFetch usa READ, y los dos componentes
añaden general directamente. La auditoría del 13/12 verificó coincidencia de secreto en las
configuraciones locales y su presencia en un bundle existente; no se repite ni se imprime esa credencial.

Diseño concreto:

1. Lecturas comerciales públicas: DTO mínimos de catálogo/facetas/colores/SEO; ninguna credencial
   general ni READ con permisos amplios. Cambiar guard de esas rutas acotadas, **no** hacer público el CRUD.
2. Usuario autenticado: reutilizar ClerkAuthGuard, verificación de sesión/authorizedParties y permisos
   backend. Mayorista se verifica en back con MayoristaGuard, nunca por isWholesale de React.
3. Compra invitada: conservarla si forma parte del negocio; no imponer Clerk a NG por conveniencia.
   Propuesta para la nueva API: contexto opaco emitido por backend, cookie Secure/HttpOnly/SameSite,
   ligado a quote/intento y protección CSRF/origen para acciones. No representa titularidad de un CUIT
   ni concede acceso a pedidos anteriores. Reutilizar sesión existente si al implementar se comprueba
   adecuada; no crear roles/otro proveedor de identidad. Ensayo WG puede usar participantes Clerk verificados.
4. Consulta del intento/pedido: exige subject/contexto que lo creó; id conocido o token READ no basta.
   No aceptar scope/userId/rol del body como autoridad. Respuesta de callback mínima y propia.
5. Administración: credencial sólo servidor o identidad administrativa autorizada verificable. Hoy
   no hay permiso administrativo fiable para reabrir histórico; conservar 403.
6. WG, Google backend y Nave: secretos sólo servidor, HTTPS/CA, sin redirects de credencial, sin
   bodies/tokens/PII en logs. Claves públicas de Clerk o Maps browser con restricciones de uso son
   distintas del token general; no intentar ocultar una clave pública publicable para resolver la fuga.

Para contexto invitado, adaptar fetch para enviar credenciales sólo al API propio, CORS con orígenes
explícitos y cookies restringidas al host/ruta necesarios, sin comodín con credentials. Acordar SameSite
compatible con el retorno Nave y probarlo. Estado mutable exige CSRF/origen; la cookie no permite
consultar ficha por CUIT. En Nest, sacar una ruta del guard de token compartido requiere aplicar
el guard de consumidor correspondiente: `AuthType('public')` por sí solo **no** protege checkout/pedido.
Usar ese decorador sin guard adicional sólo para lecturas/consultas deliberadamente públicas y mínimas.

**Secuencia futura coordinada de publicación de seguridad:** backend ofrece acceso de consumidor
acotado manteniendo contrato NG; frontend migra sus consumidores; operador revoca/rota secretos
expuestos y retira bundles/cachés antiguos, sin fallback administrativo al secreto comprometido.
No considerar resuelto hasta que el secreto viejo falle en rutas privilegiadas. La ventana temporal
de compatibilidad debe quedar explícita, mínima y autorizada. Un commit no revoca un bundle publicado.
No se ejecuta aquí ninguno de esos pasos.

Compatibilidad de callbacks ya emitidos: los enlaces NG anteriores no contienen necesariamente un
contexto nuevo de titularidad. No canjear un externalId conocido por permiso de lectura ni conservar
el READ compartido como bypass. Acordar verificación legítima del comprador/soporte y probar enlaces
anteriores a la publicación; si no se puede acreditar propiedad, dar estado mínimo o atención manual,
sin ficha privada. Es un gate de V1, no una garantía de que todas las URLs viejas seguirán iguales.

### Histórico 3f4d044: comprobación manual posterior, sólo lectura

El handler conserva READ y lanza 403 antes de buscar pedido o llamar WG. Anónimo recibe 401;
READ válido recibe ERR_HISTORICO_DESHABILITADO, incluso con un número conocido. No hay excepción
para supuesto administrador y no se debe abrir la ruta para ensayar WG.

Procedimiento para el operador, sin ejecutar en esta tarea:

1. Identificar imagen y revisión declarada sin volcar variables: `docker inspect --format
'{{.Id}} image={{.Image}} revision={{index .Config.Labels "org.opencontainers.image.revision"}}'
backend_prod`. Etiqueta ausente no prueba ni presencia ni ausencia del arreglo.
2. Cotejar image ID/digest con manifiesto de build y fuente aprobada 3f4d044 o revisión posterior
   que conserve el handler; comprobar hash del archivo compilado contra ese manifiesto.
   El Dockerfile local usa `/app` y start apunta a dist/src/main.js: verificar ruta del artefacto,
   no asumir que una copia antigua de dist corresponde al commit.
3. Desde cliente manual autorizado, GET a `/pedido/test-verificacion-seguridad/erp-historico` sin
   credencial → 401, con perfil privado READ → 403/código fijo. No pasar token en CLI/historial,
   no usar IDs de clientes, -k, curl -v ni redirects. Guardar sólo estado/código y versión.
4. Repetir con otro ID sintético, mismo resultado; confirmar en instrumentación/artefacto que
   el handler no invoca servicio, back ni WG. No basta recibir un 403 genérico de un proxy.

No certificar despliegue por HEAD local o por encontrar una cadena en un archivo. Fuente y prueba:
B:src/pedido/pedido-historico.controller.ts:9 y pedido-historico.controller.spec.ts;
guía [seguridad de históricos](seguridad-historicos-d1.md).

## 6. Catálogo, productos y precisión comercial

Contrato documental: prompt 09/12 §3.2 y confirmaciones 12/12. No se consultó hoy la API real.
La llave tienda-prueba sólo existe en PRUEBA; `/yo` confirma nombre/permisos/origen bajo CA válida.
Autorizada lectura completa **MINORISTA**, no por inferencia otras listas. PRUEBA se renueva cada
día a las 07:30; datos son copia del día previo, no stock productivo del instante.
Mantener páginas de 200 (actual), dentro del máximo remoto 500; no es necesario optimizar eso ahora.

| Necesidad React                                | WG documental                                                              | Tratamiento propuesto / bloqueo                                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| SKU/descripción/padre/hijos                    | id, descripcion, padre, esPadre                                            | Directo y agrupación backend; no SKU inventados ni nombres como identificador                                                       |
| Visibilidad/discontinuado/disponibilidad       | visible, discontinuado, disponibleWeb                                      | Fuente WG. No sumar stock NG ni restar colchón otra vez; excluir padres comprables                                                  |
| Grupo/subgrupo/familia/rubro/Grupo Web         | Campos directos, grupoWeb {id,nombre} y herencia                           | Mapearlos: el DTO local actual descarta varios. “No consumido” no significa “WG no lo ofrece”                                       |
| Marca/material/línea/origen/submaterial        | No definidos completamente en items resumido                               | Revisar respuesta autorizada; pedir campos/ruta adicional si falta. No derivar identidad por prefijo sin regla confirmada           |
| Peso Neto/pesoKg                               | No confirmado en contrato resumido                                         | Bloquea gratuidad/envío y descuentos por peso; fuente comercial por SKU requerida. No rellenar 0 ni copiar NG por defecto           |
| Color/HEX/multicolor/orden                     | No definidos en items resumido                                             | Verificar cobertura WG y DTO de color. Backend ya maneja hexes; probar qué llega realmente a swatch/dimensiones                     |
| Fotos/imagen                                   | fotos es cantidad, no URL/BLOB                                             | Conservar activos existentes autorizados o alternativa aprobada. Fotos nuevas WG están fuera de alcance; no inventar ruta de imagen |
| Minorista y precios fiscales                   | precios por lista con moneda/IVA/vigencia                                  | MINORISTA autorizado; MINORISTA CON IVA si realmente disponible. Moneda no se convierte por supuesto                                |
| Mayorista                                      | Endpoint catálogo permite lista solicitada; permiso concreto por confirmar | Clerk+MayoristaGuard; llave aprobada para MAYORISTA. No mezclar permisos ni precios con caché minorista                             |
| Cantidad/transferencia/promos                  | Reglas locales actuales en pricing/discounts y UI                          | Fuente backend única, versión de regla, prueba al centavo. WG no debe aplicar el cupón por segunda vez                              |
| Facetas/agrupaciones/Apto Alimentos/dificultad | Cobertura completa pendiente                                               | Derivar sólo de datos autorizados; documentar degradación aceptada si no esencial al ensayo                                         |

Evidencias: F:src/services/fetchProducts.ts:15, :383, :412, :434, :440, :492;
B:src/stk-item/stk-item.service.ts:79, :602, :736; B:src/erp/wg/wg-catalogo.mapper.ts:16 y :118;
B:src/erp/wg/wg-catalogo.service.ts:62; B:src/seo/seo.service.ts:16.

Lectura real prevista: `/yo`, luego todas las páginas de `/items?lista=MINORISTA`; respetar cuota
600/minuto/llave y no probar llaves erróneas. Registrar totales, SKU únicos, campos/tipos y timestamps
sin copiar payload privado a Git. Elegir cohorte real de 8–10 SKU con padre/variante/peso/color/sin stock
y no visible. Comparar con DTO servido a React; no afirmar ausencia de un campo sin revisar respuesta.
Conservar listado de candidatos y SHA256 en directorio privado fuera de Git, junto con ciclo/versión;
un hash acredita integridad del archivo, no la corrección del contrato ni autorización para difundirlo.
Si falta un dato, pedir a Federico campo y uso, después evaluar una fuente adicional autorizada;
extracción NG sigue requiriendo permiso escrito y no es prerrequisito de este plan.

La caché actual es 30 s y la paginación completa debe terminar dentro de su vigencia. Para producción,
cuota compartida entre instancias, single-flight y fallos cerrados: una lectura vieja no autoriza compra.
Stock sólo cambia al reservar en WG. No usar `desde` como feed de cambios de stock.

**Sin centavos visuales:** conservar F:src/utils/money.ts:15. Separar presentación de cálculo:
checkoutPricing.ts:8, cartPricing.ts:33 y orderPricing.ts:266 también redondean importes, no sólo texto.
Presupuesto backend con enteros/DECIMAL textual; Nave/WG reciben importe exacto concordante.
Dos renglones de $10,01 con 50%: por renglón $5,01+$5,01=$10,02; por total $10,01.
Esta diferencia y casos como $10,60 mostrado $11 necesitan política comercial aprobada, no corregir
formatPrice ni aprovechar tolerancia WG de $49 para esconder desajustes.

## 7. Dirección, Google Maps y envío: recorrido auditado

1. React captura calle/altura o s/n/ciudad/CP o precarga consulta CUIT; la protección de respuesta
   tardía evita pisar ediciones, pero no legitima revelar dirección de terceros.
2. CheckoutAdress llama POST maps/distance con dirección y pin opcional. Backend sin pin geocodifica
   y pide calle/altura; con pin usa coordenadas y salta ese chequeo. Devuelve texto, dirección y raw;
   no comprueba coincidencia de municipio/punto/domicilio de la persona.
3. El usuario confirma mapa. Al arrastrar, React geocodifica y obtiene ruta desde dirección textual
   del local; backend usa place_id fijo. Deben tener un origen/perfil de ruta único comprobado.
4. MapSelection hoy conserva sólo address/distanceKm, sin lat/lng. Se puede mover fuera de la
   zona original sin actualizar formData.city ni enlace; la tarifa sigue usando esa zona anterior.
5. React hace Math.round(km) y GET costo con provincia/departamento. El parseo inicial usa texto
   localizado, no metros numéricos; “500 m” y coma decimal son escenarios de error.
6. Tarifa actual: menor ENV-nK-GM-DELIVERY que cubra distancia **antes** de la lógica geográfica.
   Si no existe, config activa back: provincia+departamento, departamento, provincia, global;
   menor km y luego id, con NULL ilimitado. Lee precio MINORISTA NG y cambio de moneda NG.
7. Pedido NG vuelve a resolver SKU si viene distancia y exige una unidad de un único servicio;
   recalcula sus precios y peso/gratuidad. Distancia opcional conserva vía antigua y no queda
   verificada contra Google. El cálculo de peso se basa en descripción, diferente de Peso Neto de UI.
8. Desde 10 kg, servicio bonificado 100%; no pesa el servicio ENV ni se le aplica cupón. La regla NG
   agrega $1000 sólo al nominal del envío gratuito ENV sin delivery_config; no al cargo real.
   No trasladar ese detalle a WG sin confirmación del negocio.

Evidencias: F:src/components/checkout/CheckoutAdress.tsx:66, :174, :362, :515, :592, :678, :738, :805;
F:src/utils/shippingQuote.ts:33; B:src/maps/maps.service.ts:53, :74, :112;
B:src/delivery-config/delivery-config.service.ts:92, :132, :161, :245;
B:src/erp/ng-lecturas-envio.ts:22; B:src/delivery-config/delivery-config.module.ts:24;
B:src/pedido/pedido.service.ts:172, :224, :309, :389, :2148, :2510.

`F:src/data/shippingCost.ts` no tiene consumidor hallado en este recorrido: no usarlo como fuente nueva.
Simulación actual ENABLE_DISTANCE_SIMULATION=true se limita a DEV; texto 11 km y raw ficticio 3640 m
no coinciden. Prueba E2E real: build/preview aislado sin rama DEV o fixture activado sólo por harness
de tests claramente marcado. A futuro sacar constante de producción y probar que no pueda activarse
en build público; no cambiar producción ahora. Un localhost en modo DEV no demuestra Google real.

### Persistencia y campos del pedido actual

| Campos de React                                      | Uso backend actual                                                                      | Nuevo flujo WG                                                                                   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| calle, ciudad, CP, región, país, billing_address     | Componen cliente_direccion y datos de facturación                                       | Conservar snapshot separado fiscal/entrega; s/n explícito, no perder altura/CP                   |
| direccion                                            | Preferida como cliente_ubicacion resuelta                                               | Conservar confirmable, ligada a punto y revisión; no sustituye dirección fiscal                  |
| direccion_link                                       | Guardado en pedido y, si procede, cliente_direccion_link back                           | Generar/revalidar desde pin confirmado; enlace no prueba tarifa ni titularidad                   |
| distancia_envio, provincia_envio, departamento_envio | Persistidos y usados para seleccionar servicio                                          | Derivados por backend, nunca autoridad del browser; registrar metros y km aplicados              |
| costo_envio y servicio en productos                  | Recalcula precio/total; fallback de costo legacy si falta servicio positivo             | Backend añade servicio una vez y conserva base/bonificación/final exactos                        |
| ubicación pin                                        | DTO maps admite pin; POST pedido actual no lo transporta                                | Guardar pin final en snapshot back, bajo autorización                                            |
| observaciones                                        | observaciones_direccion del pedido                                                      | Sólo referencia suministrada por comprador; nunca precargar observación interna de cliente ajeno |
| entrega_estimada\*                                   | UI usa también sessionStorage; sin persistencia equivalente hallada en creación/entidad | No presentarla como promesa WG; conservar sólo si se define fuente y snapshot de compromiso      |

Fuentes: F:src/utils/orderAddress.ts:38, F:src/utils/shippingQuote.ts:66,
F:src/components/checkout/Checkout.tsx:595; B:src/pedido/dto/create-pedido.dto.ts:95,
B:src/pedido/pedido.service.ts:433, :451, :671; B:src/pedido/entities/pedido.entity.ts:79.

La selección fiscal tampoco está completa: React fija facturaTipo="none" y mantiene un TODO de
reactivación (F:src/components/checkout/Checkout.tsx:149); el DTO legacy sólo ofrece A/B opcionales
(B:src/pedido/dto/create-pedido.dto.ts:180). El contrato WG necesita letra X/A/B y condición IVA
explícita. Capturarlas/validarlas en V3 no significa inferir condición por letra ni cambiar NG fiscal
durante esta planificación; para cliente conocido WG conserva su ficha, para nuevo exige datos válidos.

Google falla/da zona ambigua: no cotizar shipping aprobado ni reservar/cobrar; error sanitario,
retry limitado o retiro. Validar s/n mediante punto preciso/cobertura, sin exigir una altura inexistente.
Timeout explícito y clasificación de fallo son pendientes: axios actual no fija timeout en esas llamadas.
Ni un clic en el mapa ni Google prueban que sea domicilio del comprador; sí permiten calcular una ruta
al destino declarado de manera verificable por servidor.

## 8. Contrato propuesto de dirección y cotización React–NestJS

**API nueva de tienda, no API WG.** Nombres V2 diferencian la solicitud ampliada del prototipo interno
productos/medio actual. El anterior documento de envío V1 era conceptual, no contrato publicado.
Rutas propuestas: `POST /checkout-wg/cotizaciones` y reutilización de `/maps/distance` como vista
previa acotada; el presupuesto final verifica el pin/destino en backend. No existe ninguna de esas
garantías de cotización por tener ya el GET costo NG.

```ts
type DireccionEntregaV2 = {
  calle: string;
  numero: string | null;
  sinNumero: boolean;
  localidad: string;
  departamento: string;
  provincia: string;
  pais: string;
  codigoPostal: string | null;
  referencia?: string;
};
type SolicitudCotizacionV2 = {
  version: 2;
  productos: { sku: string; cantidad: number }[];
  medio: 'online' | 'transfer';
  factura: 'X' | 'A' | 'B';
  clienteFiscal: {
    documento: { tipo: 'CUIT' | 'DNI'; numero: string };
    condicionIva: 'CF' | 'RM' | 'RI' | 'EX' | 'NC';
    datosClienteNuevo?: {
      apellido: string;
      nombres: string;
      email: string;
      telefono: string;
    };
    domicilioFiscal?: {
      calle: string;
      numero: string | null;
      sinNumero: boolean;
      localidad: string;
      provincia: string;
      pais: string;
      codigoPostal: string | null;
    };
  };
  contactoEntrega?: { nombre: string; telefono: string };
  codigoCupon?: string;
  entrega:
    | { modo: 'pickup' }
    | {
        modo: 'shipping';
        direccion: DireccionEntregaV2;
        pin?: { latitud: string; longitud: string };
        revision: number;
      };
};
```

Cliente nuevo y contactos reales se validan antes de congelar el presupuesto/intento, con las reglas
WG de documento/IVA/nombre. Para cliente conocido se recuperan sólo por el backend los datos cuya
reutilización corresponda; no se vuelven a publicar ni se aceptan cambios de ficha desde el browser.
No usar hints enmascarados como mail/teléfono fiscal o de entrega.
Lista mayorista/moneda/precios/peso/transporte no los decide ese body: vienen de permisos y fuentes backend.
Productos no incluyen ENV aportados por React: Nest agrega el servicio aprobado, evitando dobles cargos.

**Respuesta propuesta:** id opaco de cotización, versión, fecha de emisión/vencimiento y hora backend,
huella calculada en servidor, destino confirmable (texto, dirección y pin), metros verificados,
km tarifarios, masa total en miligramos textual, moneda validada, líneas exactas, tarifa base,
bonificación, costo efectivo, impuestos/descuentos y totalCentavos **strings**. En retiro: entrega null,
costo cero y sin servicio; peso puede ser null sólo si ninguna regla comercial lo necesita.
La respuesta no contiene credenciales, raw Google, atributos internos del delivery ni ficha de terceros.

Invariantes backend:

- Scope del contexto confiable; id opaco y huella no sustituyen autorización. Cotización de otro
  contexto no puede consultarse ni usarse; sesión Clerk no autoriza otro CUIT por sí misma.
- Pin final y dirección deben ser coherentes con zona/cobertura. Metros numéricos del proveedor;
  kmTarifa=floor((metros+500)/1000), conservando entero más cercano para distancias no negativas.
- Masa exacta por SKU/cantidad desde fuente autorizada, sin servicios; umbral **10_000_000 mg**.
  Peso desconocido no equivale a cero para shipping ni habilita gratuidad. Neto/embalado debe acordarse.
- Dinero BigInt/DECIMAL textual; centavos como strings, precio WG hasta cuatro decimales cuando
  corresponda. Impuestos y redondeo por renglón acordados; cotización de moneda confirmada, sin default 1.
- Conservar original escrita, destino confirmado, contacto de entrega y fiscalidad separados.
  Persistir snapshot/política de ruta, origen, precio/moneda, versión de tarifa/config y fuente/peso por SKU.
- Vigencia local del presupuesto distinta de reserva WG. El prototipo usa 30 s de cotización y lease:
  no son 15/20 min ni deben extenderse en cada GET. Confirmar presupuesto fresco al final del checkout.

Invalidar presupuesto por pin/dirección/zona, SKU/variante/cantidad/masa, modo envío, medio/factura/cupón,
tarifa/origen/lista/moneda o expiración. Cambiar cantidad puede conservar confirmación geográfica,
pero requiere presupuesto nuevo. Cambiar pin invalida aunque no cambie el texto. Backend comprueba
versiones al confirmar; una tarifa nueva exige aceptación, no un cobro distinto silencioso.
React descarta respuestas antiguas con revisión/contador y no restaura cotización invalidada.

### Traducción a WG, sin campos nuevos

Contrato existente: B:src/erp/wg/wg-contracts.ts:20 y :46,
B:src/erp/contracts/pedido-erp.ts:10 y B:src/erp/wg/wg-order.mapper.ts:146.

- Conservar **un servicio** en items, cantidad 1, precio nominal válido. Para gratuidad, ajuste
  **-100** según mapper actual (React/NG expresa bonificación +100). Pendiente prueba WG real del signo/nominal.
- El importe efectivo ya está en el renglón; `envio.costo="0.00"` evita duplicarlo. Envío pago no
  debe además volver a sumar el mismo costo en cabecera. Cupón no bonifica flete.
- `envio.modo="envio"`, direccion confirmada textual, transporte sólo código validado o null;
  retiro usa retira/dirección vacía/null/costo cero y sin servicio.
- Pin, km, quoteId, peso, versiones y JSON Google se guardan **en back**, no se agregan a WG.
  Si el local necesita pin/enlace, acordar acceso autorizado o representación documentada; no inventar
  campos `envio.latitud`/`envio.peso` ni un protocolo en notas sin consentimiento.
- Confirmar si el nominal +$1000 heredado de NG debe existir en WG; no trasladarlo al cargo real.

## 9. Contrato propuesto de intento y estado de checkout

Rutas **propuestas, inexistentes hoy**, de la API NestJS de tienda:

| Operación                                     | Solicitud / respuesta                                                                             | Control y efecto                                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST `/checkout-wg/intentos`                  | Header Idempotency-Key; `{version:2,cotizacionId,revisionAceptada}` → intento mínimo              | Scope del contexto; presupuesto y datos comerciales validados por backend. No acepta total/precio/peso ni un supuesto clienteValidado del browser |
| GET `/checkout-wg/intentos/:id`               | Estado local, reserva remota resumida, pago confirmado o incierto, error/retry y antigüedad       | Sólo titular/contexto; no tiene side effect de crear reserva/pago; vencimiento local perezoso puede actualizar observación interna                |
| POST `/checkout-wg/intentos/:id/pago`         | Solicitud estable ligada al intento → acción propia: enlace Nave o instrucciones de transferencia | Sólo reserva confirmada/vigente, una preparación por generación. Link nunca significa cobrado                                                     |
| POST `/checkout-wg/intentos/:id/comprobantes` | Archivo controlado y referencia del intento → pendiente/a verificar/revisión                      | Titular, transferencia y estado compatible; storage privado; no pago aprobado                                                                     |
| POST `/checkout-wg/intentos/:id/cancelacion`  | Motivo/clave de operación → resultado o pendiente/revisión                                        | No route administrativa WRITE del browser; prohibir histórico y cobro local no cancelable                                                         |

Las nuevas respuestas son DTO, no entidad Pedido. Distinguen id del intento, externalId comercial y
referencia financiera; evitan el error actual de data.id frente a data.pedido.id. Ninguna ruta expone
tokens de lease, hash de claves, payload bruto, credenciales ni información de otro pedido.
La acción de pago es contrato de tienda; no inventa estructura de respuesta Nave ni nuevos campos WG.

Forma mínima propuesta de reconsulta: `{version:2,intentoId,externalId,estado,cotizacionId,
reserva:{confirmada,venceEn,observadaEn},pago:{preparacion,referencia,confirmacion},error,
actualizadoEn,datosRemotosObsoletos}`. Esos nombres/valores pertenecen a la API de tienda, no se envían
a WG. La confirmación financiera sólo puede venir del ledger/evidencia verificada; no se deriva del
booleano de reserva. No exponer un enlace ajeno ni una referencia de pago como si fuera autorización.
Al solicitar pago se devuelve la acción tipada NAVE con enlace propio verificado o TRANSFERENCIA
con instrucciones aprobadas, o estado pendiente; nunca ambos. Consultar no crea intención nueva.

Semántica HTTP propuesta: crear intento 201, replay 200; ambos pueden traer estado aún no pagable.
Preparación en curso puede contestar 202 con reconsulta; sólo la acción admitida por estado permite
continuar. 401/403 identidad, 404 recurso ajeno/inexistente, 409 contenido/quote/revisión incompatible,
423 mantenimiento/no habilitado, 429 límite y 502/503 dependencia según error clasificado. Error local
común `{code,message,retryable,correlationId}` y Retry-After cuando se conoce. No trasladar ciegamente
un error WG al browser ni convertir 201/202 en éxito de compra.

**Idempotencia:** clave aleatoria estable por confirmación; normalización canónica de SKU/cantidades,
medio, factura/cliente, entrega y presupuesto aceptado. UNIQUE sobre scope+clave derivada y externalId,
locks de fila y generación. Misma clave/contenido → mismo intento y resultado; contenido distinto → 409.
El prototipo V1 permite otra compra con otra clave. En V2 se propone además consumir cotizacionId
una sola vez, con unicidad/lock en back: dos claves para la misma confirmación no crean dos reservas;
la segunda devuelve conflicto y referencia propia del intento para recuperar, sin datos de tercero.
Otra compra intencional requiere presupuesto nuevo; no es una deduplicación global de carritos iguales.
Esta restricción nueva requiere SQL/test nativo y no se presenta como ya implementada en V1.

React conserva id/clave/revisión de intento activo y snapshot mínimo de selección sin PII sensible;
recarga o pérdida de respuesta consulta ese intento y reutiliza la clave. Pestañas comparten una
identidad activa por confirmación; no generar una nueva al montar, hacer retry o recibir 503.
Guardar clave no concede acceso a otros contextos. No persistir token de servicio en localStorage.

Carrito actual persiste productos/precios completos y sincroniza con catálogo
(F:src/context/CartContext.tsx:24 y :84; F:src/utils/cartCatalogSync.ts:26). Seguir permitiendo editar
el carrito no reservado, pero quote/intento congelado no se modifica. Una actualización de catálogo
no puede cambiar por detrás los importes del intento que está pagando.

### Estados para React (locales existentes, no estados nuevos de WG)

| Estado del intento | Mensaje/acción funcional                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| COTIZADO           | Cotizado localmente, ALTA aún por reclamar; sin reserva ni pago habilitado                      |
| RESERVANDO         | Confirmando disponibilidad; bloquear doble confirmación y reconsultar                           |
| RESERVA_INCIERTA   | Verificando reserva; sin pago ni nuevo externalId automático                                    |
| RESERVADO          | Reserva vigente según backend; mostrar reservaVence y habilitar preparación una vez             |
| RESERVA_RECHAZADA  | Informar falta/rechazo; conservar carrito y corregir antes de nueva compra                      |
| VENCIDO            | No pago; conservar/recuperar selección. Otro intento sólo tras resolver cualquier efecto previo |
| INICIANDO_PAGO     | Preparando acción; no recrear intención por doble clic                                          |
| PAGO_INCIERTO      | Puede haber intención; consulta/conciliación, no otro enlace por asumir fracaso                 |
| PAGO_PREPARADO     | Mostrar acción existente; todavía no mostrar pago acreditado                                    |
| REVISION           | Estado seguro según evidencia financiera; atención local, sin success artificial                |

El pago aprobado/conciliado necesita evidencia financiera aparte: no se infiere sólo de estos estados.
Polling consulta back, con backoff/Retry-After, pausa al ocultar pestaña y cancelación de respuestas viejas;
servidor agrega/cacha consultas WG y respeta presupuesto global de llamadas. No una llamada WG por render.
El callback nunca toma parámetros payment_id/estado de URL como prueba de aprobación.

Hoy PaymentCallback sólo distingue APROBADO/RECHAZADO/CANCELADO/PENDIENTE y limpia carrito incluso con
transferencia pendiente (F:src/pages/PaymentCallback.tsx:355 y :375). La rama WG debe conservar selección
recuperable hasta confirmar el resultado, o almacenar copia ligada al intento para restaurar al vencer.
No borrar carrito por timeout o por ver un link; no cambiar esa regla NG silenciosamente.

## 10. Reserva WG e integración de la persistencia existente

El servicio local ya ofrece crear/consultar, iniciarReserva, registrarReserva y conciliación,
con locks, tokens y estados inciertos; no hace HTTP (B:src/erp/checkout-wg/checkout-wg-intento.service.ts:52,
:124, :141, :279, :327). Su solicitud actual admite sólo productos/medio; versión ampliada requiere
dominio de hash nuevo y snapshot, no alterar filas previas ni reinterpretar replays V1.

Secuencia a implementar:

1. Validar contexto, mantenimiento, presupuesto, destino, importes y límite compatible con proveedores.
   El prototipo soporta DECIMAL grande; los mappers de ALTA/COBRO existentes usan number seguro:
   rechazar desbordes **antes** de reservar o adaptar puente a texto, nunca castear BigInt sin control.
2. Transacción única **back**: congelar intento/presupuesto, establecer externalId estable, crear
   pedido local WG si hace falta y operación ALTA/outbox inequívocamente asociada. Reutilizar outbox;
   refactor mínimo para compartir EntityManager en vez de una transacción anidada independiente.
3. Cerrar transacción. Request del checkout o worker reclama **la misma operación** mediante lease/CAS;
   no dos envíos paralelos por dos coordinadores. Cuerpo canónico estable persistido antes del HTTP.
4. POST WG `/api/servicio/pedidos`, origen tienda, reservar true y medio NAVE/TRANSFERENCIA según
   selección; idempotencia documentada origen+externalId. No reservar al agregar al carrito.
5. HTTP 200 sólo habilita pago si corresponde al intento, no histórico, estado reservado y vencimiento
   válido/futuro. recibido no basta. facturado/entregado/replay pagado no permite abrir otra intención.
6. Persistir resultado resumido/estado/generación en back. Si falla ese commit tras HTTP, al recuperar
   consultar WG con el mismo externalId; no generar otro ni reenviar el carrito con valores nuevos.
7. Timeout/red/5xx: intento incierto, sin habilitar pago. Consulta y eventual reenvío del mismo POST
   con mismo cuerpo conforme idempotencia WG; reintentos durable no sustituyen confirmación al usuario.

No mantener una transacción DB abierta durante Google/WG/Nave. No esperar hasta 30 minutos en cola
para recién reservar después de cobrar. La confirmación del checkout necesita el resultado de reserva;
la cola asegura recuperación, no aprobación comercial por estar “encolado”.

WG administra expiración (15 Nave/20 transferencia), no un cron nuevo de tienda. Guardar hora backend
de observación y reservaVence para UI sin adivinar zona horaria. Reenvío/consulta no reinicia el plazo.
Si se intenta cambiar dirección/carrito después de reservar, resolver/liberar la operación previa cuando
proceda antes de otro intento. Si el enlace Nave viejo puede seguir cobrando, resolver esa intención antes.

Las dos migraciones locales son manuales y no aplicadas aquí. `20261212_create_checkout_wg_intento.sql`
sólo acepta base nueva we_tech_checkout_test/MySQL 8.0.46 y prefijo test-; no sirve tal cual para producción.
La de proyección requiere MySQL 8.0.16+, FK y triggers; no es necesaria para probar intento aislado.
Extensiones de quote/intento/outbox se presentan en SQL manual separado, se prueban en motor descartable
y nunca ejecutan synchronize sobre ERP. No crear otra base comercial paralela a WG.

## 11. Nave, transferencias y sincronización mínima

### Nave

Actual: pedido/reserva NG antes de intención; amount ARS con toFixed(2), duration_time=3000,
logs de billing/body, sin intención recuperable en entidad Pedido. Webhook público consulta Nave;
rama NG no exige resp.ok ni correspondencia económica completa del pedido antes de aprobar.
Rama WG tiene mapper más estricto. Fuentes: B:src/pedido/pedido.service.ts:590, :696, :773, :928, :994;
B:src/pedido/nave-payment.mapper.ts:7; B:src/pedido/nave-payment-wg.mapper.ts:12.

Plan mínimo:

- Sólo preparar intención desde reserva vigente, por operación local única. Persistir externalId,
  referencia del proveedor, importe/moneda exactos y estado de preparación; recuperar la misma
  intención si la respuesta se pierde. No interpretar excepción como creación fallida.
- La semántica/unidad de duration_time, consulta/cancelación e idempotencia de creación requieren
  documentación y sandbox. No fijar “3000=15 minutos” ni prometer que el enlace deja de cobrar al vencer WG.
- Verificar URL/host de consulta, TLS, timeout, no redirects de credenciales, HTTP/JSON válidos y estado
  confirmado por Nave. Validar pedido, operación estable, monto exacto, moneda, débito/crédito y entorno;
  comparar con snapshot, no valores del webhook o browser. Firma sólo si contrato Nave la ofrece;
  un secreto compartido público o CORS no es firma del proveedor.
- Registrar evento verificado y operación COBRO de forma durable antes de ACK exitoso que implique
  responsabilidad asumida. Repeticiones/concurrencia se arbitran por identidad financiera UNIQUE.
  Si no hay identidad suficiente, revisión segura; UUID de observación no prueba deduplicación económica.
- Mensaje recibido o callback no aprueba pedido. WG puede reservar y después perder prioridad ante cobro
  local: pago con pagadoSinStock necesita atención, no reembolso automático ni nuevo descuento de stock.
- Quitar logs con PII/cuerpo/URLs sensibles en el cambio de seguridad correspondiente, conservando
  códigos, tiempo, correlationId y estado sin secretos. No usar datos de producción para probarlo.

### Transferencia

Actual: NG reserva stock y genera comprobante comercial antes de cobrar; instrucciones/callback,
cron busca vínculo de cobro y aprueba en back. La comprobación de vínculo no demuestra pago completo.
Fuentes: B:src/pedido/pedido.service.ts:520 y :1896;
B:src/pedido/pedido-expiration.service.ts:148 y :182.

Para WG: instrucciones sólo después de reserva confirmada de 20 minutos; ningún cobro por subir PDF.
Adjunto `/pedidos/tienda/:externalId/comprobante` con nombre/base64 según contrato; backend valida
pertenencia, estado, tipo/magic/ tamaño y nombre seguro. Contrato permite PDF/JPG/PNG/WEBP, hasta
1,5 MB y cinco adjuntos; confirmar cantidad exacta de bytes del límite antes de aceptación final.
Storage privado, hash, trazabilidad y retención; no base64/PII en logs ni Git.

WG devuelve pagoAVerificar y administra pausa del reloj; no configurar otro TTL local. Adjuntar no
equivale a pago completo. Después del cobro del local, consultar estado/documento vigente/saldo y
evidencia de cobro, detener aviso pendiente sólo con confirmación adecuada. No aceptar aprobación
manual como sustituto de conciliación financiera ni sumar stock en back.

### Operaciones persistentes y cancelación

Outbox hoy tiene tipo VARCHAR(5) y sólo ALTA/COBRO (B:src/erp/outbox/erp-outbox.entity.ts:29 y :42).
No puede recibir LIBERAR/CANCELAR/COMPROBANTE sin cambio. Para cubrir aceptación se propone ampliar
de forma manual y compatible la operación persistente/dispatcher sólo a esas acciones necesarias,
sin otra cola. El cambio se diseña en V5 y se prueba antes de aplicarlo; V4 no lo necesita para reservar.
El archivo se referencia por id/hash privado, no se copia como payload enorme y público de outbox.

Idempotencia de adjunto/cancelación y evidencia de reconsulta requieren confirmación WG real.
Si un adjunto queda incierto, no repetir a ciegas suponiendo deduplicación remota no documentada.
Liberar reservado / cancelar facturado son rutas documentadas; histórico no es operable.
NC emitida no demuestra devolución de dinero; devolución pendiente se presenta separadamente.

### Estado remoto mínimo

Usar contratos D2.1 y persistencia local donde aporte la última observación válida, error y antigüedad.
Consultar al abrir/reconsultar estado y con frecuencia agregada limitada, no añadir cron para vencer WG.
Seguir factura original/vigente/reemplazaA, NC, saldo y cobro local; X→B no deja UI apuntando a X anulada.
Saldo cero no atribuye nuestro pago; distinguir “saldo comercial saldado según WG” de “operación Nave
aplicada”. Si falta prueba por operación, revisión humana, nunca enviar un cobro nuevo para comprobarlo.
Pedidos ya cobrados en local no se cancelan automáticamente. Pendientes de proveedor/local se ven en
la UI como tales, no como compra fallida que invita a pagar otra vez.

## 12. Pagos tardíos, históricos, reintentos y recuperación

La tabla preparada pedido_wg_proyeccion es exclusiva de pedidos locales WG: no cambiar históricos
NG a WG para aprovecharla. El histórico puede consultarse on-demand mediante el servicio privado
existente y sus contratos; no necesita una migración/re-ALTA de pedidos viejos. Si más adelante se
requiere cachear su lectura, diseñar esa persistencia de forma explícita, sin mezclarla con la proyección WG.

Hay incompatibilidad comprobada: B:src/erp/wg/wg-erp.adapter.ts:33 hace preconsulta y exige pedido
no histórico; :48 rechaza caminoViejo y para COBRO no admite ausencia. Outbox requiere pedido WG
(B:src/erp/outbox/erp-outbox.service.ts:298), reclama WG y exige pedido PENDIENTE (:419 y :488).
El webhook de NG bloqueado guarda REVISION local (:940 y :1308 de PedidoService), pero eso **no**
entrega el dinero observado al Buzón del local. Resolver estos tres filtros, no sólo la clasificación HTTP.

Diseño: evento financiero válido independiente de origen comercial, guarda operación/importe/moneda,
identidad del pedido o falta de ella y estado de entrega a WG. Después del corte, COBRO a WG también
para NG históricos/ausentes/tardíos, sin cambiar erp_camino=NG, reenviar ALTA ni tocar stock NG.
Conservar el veto a mutaciones históricas para liberar/cancelar/comprobante. Las revisiones deben ser
visibles al local: ACK de WG/Buzón y responsable humano; no sólo una fila interna nunca despachada.

| Respuesta/situación WG                        | Tratamiento del backend y React                                                                                                                       |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200 reservado vigente                         | Reserva habilita preparar pago una vez; nunca marca cobrado                                                                                           |
| 200 histórico                                 | Sólo consulta; no ALTA, liberar/cancelar ni otro enlace                                                                                               |
| 404 detalle.pagoGuardado                      | Resultado financiero recibido por WG, con seguimiento local; no “pago perdido”, no reenviar el cobro indefinidamente                                  |
| 404 caminoViejo en mutación                   | Rechazo; mantener histórico NG y acciones deshabilitadas. No bloquea el aviso financiero distinto                                                     |
| 404 común/sinPedidos                          | Ausencia/configuración según contexto. Consulta histórica no crea pedido; sólo ALTA explícita de intento nuevo autoriza alta, no un 404 genérico      |
| 409                                           | Contenido distinto, no éxito idempotente; conflicto/revisión, no repetir igual                                                                        |
| 422 noHay                                     | Cliente no paga; conservar carrito; sin reserva parcial                                                                                               |
| 422 pagoNoCubre + pagoGuardado                | Dinero conservado a revisión; no pedido pagado ni retry automático. Más de $49 no factura; tolerancia menor la decide WG, no excusa cálculos erróneos |
| 422 pagadoSinStock + pagoGuardado             | Dinero a revisión local, no nuevo descuento ni devolución inferida                                                                                    |
| 401/403/423                                   | Frenar/configuración/permisos, avisar responsable; nunca fallback automático NG                                                                       |
| 429                                           | Respetar espera; distinguir cupo válido de bloqueo por llave errónea. Actual worker usa 15 min sin Retry-After para ambos: revisar tratamiento        |
| 503 ocupado y Retry-After                     | Reintentar mismo cuerpo/identidad tras espera; WG documenta que no guardó nada                                                                        |
| Red, timeout, 5xx ambiguo o crash tras enviar | Consultar/reconciliar; mismo externalId/operación, sin compra o cobro nuevo por suposición                                                            |

Clasificador existente: B:src/erp/wg/wg-api-error.ts:27; worker B:src/erp/outbox/erp-outbox.worker.ts:173.
Decidir por status y campos, nunca por texto de error. Un body inválido o identidad cruzada no confirma éxito.

Recuperación durable: lease + generación, reintento acotado y siguiente fecha persistida, última evidencia,
cola BLOQUEADA/REVISION y seguimiento humano. Si agota intentos no desechar ni abandonar cobros:
revisión visible y reanudación autorizada con la misma identidad. Reinicio no limpia ni regenera claves.
Antes de ofrecer “comprar de nuevo”, comprobar intención Nave anterior/operaciones inciertas.
El polling de UI no debe reenviar operaciones de dinero ni liberar reservas por su cuenta.

## 13. Mantenimiento efectivo, flags y procesos que continúan

Backend ya bloquea compras/ERP y cron NG; frontend no tiene cartel integrado hallado.
Fuente: B:src/erp/erp-write-policy.ts:1, B:src/erp/erp-write.guard.ts:9,
B:src/erp/erp-data-source.ts:10, B:src/pedido/pedido-expiration.service.ts:35, :149 y :209.

Objetivo: catálogo disponible; nuevas compras e intenciones online rechazadas por backend aunque
se llame directo; cartel React, acciones deshabilitadas y carrito conservado. Texto acordado:
**“Estamos en mantenimiento. Volvemos en 2027, recargados y con muchas mejoras. ¡Feliz año!”**
No aceptar pedidos para despachar después del cartel y no usar WG_PAUSA como checkout nocturno.

El bloqueo no impide registrar en back un webhook financiero verificado, consulta propia de estado,
registro de usuario o avisos autorizados. dm_espera hoy necesita UPDATE en repetidos y guard la bloquea;
acordar INSERT-only/idempotencia o permiso concreto, no abrir UPDATE general. Log de acciones permitido
debe ser no bloqueante para la venta, con diagnóstico seguro en back. HTTP esperado de rutas ERP 423
no coincide con 503 actual: cambiar y probar contrato junto a sus consumidores, sin hacer público el CRUD.

Contrato de tienda propuesto para UI global: GET `/tienda/estado` → `{comprasHabilitadas,mensaje,
actualizadoEn}`. Es ruta nueva mínima, sin WG token ni nombres/valores de env. App/Checkout la usan
para cartel/acciones, con actualización acotada; su caché no autoriza una compra si backend ya cerró.
No depender sólo de una variable VITE compilada ni de una cabecera de bypass enviada por React.

Worker actual se apaga en mantenimiento y no usa WG_API_ACTIVA como condición. V6 debe separar
elegibilidad de ALTA nueva de COBRO verificado ya recibido: persistir durante cierre y enviar cuando
WG lo admita, sin iniciar compras. Si la base WG está cerrada, retener y reintentar; no perder evento
ni afirmar que está visible en el Buzón hasta ACK. Acordar ventana de cobros con Federico.

| Flag real                            | Comportamiento actual                                                  | Dependencia para estado objetivo                                                                |
| ------------------------------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| WG_API_ACTIVA                        | true rechaza arranque; resolver crea sólo NG                           | Conectar V4/V5 y validación de composición antes de admitir true                                |
| WG_LECTURAS_ACTIVAS                  | true sólo APP_ENV=test, ERP readonly y despacho false; bloquea compras | Separar modo de catálogo de ensayo de composición comercial validada, preservando fallo cerrado |
| WG_DESPACHO_ACTIVO                   | Activa worker si no mantenimiento/pausa, aun con API false             | No usar API false como kill-switch universal; gate por operación y entorno                      |
| ERP_SOLO_LECTURA                     | Bloquea escrituras ERP, no back                                        | Excepciones acotadas y grants realmente compatibles                                             |
| TIENDA_MANTENIMIENTO                 | Rechaza compra/intención y bloquea ERP                                 | Conservar, agregar exposición mínima de estado a React; no mandar todo process.env              |
| WG_PAUSA                             | Frena despacho, no reemplaza cierre de compras                         | false en régimen; no usar para recibir pedidos en el corte                                      |
| PEDIDO_TRANSFER_APPROVAL_ENABLED     | Controla cron NG de aprobación; por omisión habilitado                 | false para corte/ensayo WG sin alterar valores NG actuales aquí                                 |
| STOCK_RESERVA_RECONCILIATION_ENABLED | Controla reconciliación NG; bloqueo ERP la detiene                     | false para corte/WG; no liberar viejas filas contra stock ya administrado por WG                |

Otros parámetros: APP_ENV/PORT, WG_API_URL/TOKEN/CA, WG_API_TIMEOUT_MS, WG_CATALOGO_MONEDA;
cron PEDIDO_TTL_CRON, PEDIDO_TRANSFER_APPROVAL_CRON y STOCK_RESERVA_RECONCILIATION_CRON no son
interruptores de negocio. CATALOGO_AUTH_ME de herramientas no autoriza usuarios ni cambia un pago.
No copiar valores privados ni .env de backend_prod a la instancia de ensayo.

## 14. Siete entregas verticales y aceptación por recorrido

Cada entrega empieza con diff revisable y pruebas; sólo después se pide publicación independiente.
La partición Git/lint/prepare.ps1 ya inventariada se retoma al cerrar este plan, sin otra fase de auditoría.

### V1 — Seguridad completa del consumidor

**Implementacion local V1 (14/12):** ver contratos efectivos, SQL manual,
limites de callbacks y sustitucion coordinada en [seguridad-historicos-d1.md](seguridad-historicos-d1.md).
El texto del plan conserva su diagnostico inicial; no se ejecutaron publicacion ni rotacion.

- **Backend:** DTO CUIT mínimo; acceso acotado a catálogo/maps/cupones/NG checkout; consulta propia de
  pedido; identidad Clerk/contexto invitado; administración separada. Mantener histórico cerrado.
- **React:** api.ts/Checkout/CheckoutAdress/PaymentCallback/fetchProducts/EcommerceUserContext según
  matriz; eliminar generales y READ privilegiado sin romper compra invitada ni sesión mayorista.
- **Contrato:** DTO mínimos y política de acceso/errores compartida; quote/attempt nunca por CUIT como owner.
- **BD:** posible vínculo de contexto/propiedad en back; definir mínimo usando infraestructura existente.
  Sin DDL ERP. Sin necesidad de WG para verificar denegaciones.
- **UT/IT/E2E:** DTO sin privados, anónimo/Clerk/contexto ajeno/expirado, token viejo, CSRF/origen,
  callback y NG completo. **Aceptación:** compra NG equivalente y ninguna lectura/mutación privilegiada
  con credencial del browser. Publicación/rotación coordinadas, no ejecutadas ahora.

### V2 — Catálogo WG usable por React

**Implementacion local V2 (14/12):** contratos y lectores WG independientes de NG,
preview React y procedimiento GET manual en [catalogo-wg-v2.md](catalogo-wg-v2.md).
Pendiente evidencia WG real y metadatos no confirmados; compra bloqueada, sin V3.

- **Backend:** cubrir catálogo/facetas/colores/SEO/ficha condicional; completar campos WG descartados,
  caché y límites; preservar mayorista bajo autorización. Sin fuentes NG copiadas por omisión.
- **React:** mapear variantes/agrupación/pesos/colores y mantener formato; estado de indisponibilidad
  sin vaciar carrito o reemplazarlo por precios inventados.
- **Contrato/WG:** matriz §6, listados permitidos y moneda/IVA; GET autorizado completo, cohortes reales.
- **BD:** no migración comercial requerida por defecto. Metadato propio adicional sólo justificado.
- **UT/IT/E2E:** paginación/duplicados/caché/rate limit; UI con variantes/publicabilidad; mayorista 401/403.
  **Aceptación:** todos los SKU de cohorte explicados, precio/moneda/disponibleWeb concordantes y sin
  dependencia NG oculta en los lectores migrados. Fuente de peso/servicio resuelta para shipping posterior.

### V3 — Dirección y presupuesto comercial exacto

- **Backend:** cotización V2 autorizada, pin/ruta/zona backend, LecturasEnvio WG, reglas de tarifa/gratuidad,
  descuentos/impuestos/moneda y snapshot inmutable. No cambiar NgLecturasEnvio global ni DTO legacy.
- **React:** pin final, revisión/cotizaciónId, invalidación por carrito/destino/condiciones, confirmación
  de precio nuevo; sin simulación en E2E real ni cálculo monetario como autoridad.
- **Contrato:** §8; tabla compartida de errores locales, strings de dinero y revisión.
- **BD:** persistencia de quote/snapshot en back, vinculada a contexto; SQL manual para alcance necesario.
- **WG:** SKU servicio/peso/precio/IVA y transporte; sin campos GPS inventados.
- **UT/IT/E2E:** 9,999/10/10,001 kg, cambio de marcador/zona y dirección, km ±0,5, Maps caído, tarifas
  cambiadas, retiro sin domicilio. **Aceptación:** backend reproduce total exacto y un servicio; costo
  manipulado no cambia importe; no 100% por peso desconocido. Formato sin centavos intacto.

### V4 — Intento idempotente y reserva antes de pagar

- **Backend:** versionar request/hash, vincular quote y operación ALTA/pedido en transacción back;
  composición WG sólo en test autorizado; consumidor y worker compiten por misma operación.
- **React:** clave estable, reconsulta por id, estados §9, recarga/retry sin nueva reserva, carrito conservado.
- **Contrato:** rutas propuestas de intento, DTO de reserva y error; no exponer entidades ni tokens.
- **BD:** ensayo nativo de migración existente y SQL ampliado seguro antes de usar; no migrar producción.
- **WG:** ALTA idempotente y GET por externalId, reservaVence y medio explícito.
- **UT/IT/E2E:** doble clic/pestañas, concurrencia de procesos, COMMIT incierto, reinicio, timeout WG,
  409, 422, 503 y rechazo de pago previo. **Aceptación:** una reserva, cero pagos sin reservado vigente;
  reservado comunicado sólo con evidencia remota. No cambia POST /pedido NG ni su stock.

### V5 — Dinero, transferencias y resultado recuperable

- **Backend:** intención Nave persistente/recuperable, evento verificado, COBRO idempotente incluso NG
  histórico/ausente; revisión visible al local; adjunto, consulta mínima/vigente y cancelación requerida.
- **React:** acción propia online/transferencia, subir archivo, pagoAVerificar/revisión/saldo/NC claros,
  callback propio, recuperación sin otro cobro y carrito al vencer.
- **Contrato/BD:** referencia financiera única; extender dispatcher/outbox sólo lo necesario para
  liberar/cancelar/comprobante, con SQL manual compatible y storage privado de archivo.
- **WG/Nave:** sandbox, expiración/enlace tardío y conciliación; retorno de pagoGuardado y documentos.
- **UT/IT/E2E:** duplicados simultáneos, pago antes del pedido, tardío, importe/moneda/pedido cruzados,
  cobro parcial/local, NC sin devolución y fallo tras enviar. **Aceptación:** ningún pago perdido ni
  doble operación, y ACK/revisión realmente visible en WG. No aplicar stock manual NG a un flujo WG.

### V6 — Mantenimiento y preparación operativa

- **Backend:** flags/composición coherentes; operaciones financieras continúan durables, compras cerradas,
  readonly real con excepciones de registro/avisos y errores 423 según contrato aprobado.
- **React:** cartel exacto, catálogo visible, compras y pagos deshabilitados, consulta de intentos propia;
  estado público mínimo de mantenimiento servido por backend, sin revelar configuración.
- **Contrato/BD/WG:** prueba de permisos reales en copia y renovación de conexiones; calendario y llave
  real se preparan privadamente; sin migración ERP ni cuenta general adicional por conveniencia.
- **UT/IT/E2E:** llamada directa a API con cartel, webhooks durante cierre, reconexión, avisos/registro,
  cron NG y reapertura bloqueada por error. **Aceptación:** ni pedido nuevo ni intención online durante
  mantenimiento, ni write comercial ERP; los pagos anteriores quedan registrados y recuperables.

### V7 — Ensayo general y aceptación

- **Ambos repositorios:** artefactos identificados y entorno aislado; sin nuevas funcionalidades de último
  momento. Consolidar evidencia §16 y hoja §17 con responsables.
- **BD/servicios:** copias propias autorizadas, WG PRUEBA y Nave sandbox identificados; lote completo
  dentro de la misma renovación diaria. No usar la cuenta productiva para simular readonly.
- **Pruebas:** quince casos reales más fronteras de seguridad/envío; mocks son prerrequisito, no resultado.
- **Aceptación:** cero bloqueantes críticos, operaciones económicas concordantes, evidencias y revisión
  humana. Si no se alcanza, registrar alcance parcial y mantener cierre/no activación; no declarar aprobado.

## 15. Dependencias, trabajo paralelo y fechas

Archivos de cambio por entrega (los nombres nuevos siguientes son **propuestos**, no fuentes ya existentes):

| Entrega | Backend a tocar / agregar                                                                                        | Frontend a tocar                                                                                  | Pruebas de referencia                                                                                                          |
| ------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| V1      | vta_cliente.controller/service, common/guards, auth, pedido.controller y DTO de consulta propia                  | services/api.ts, Checkout, CheckoutAdress, PaymentCallback, fetchProducts, EcommerceUserContext   | vta_cliente.consulta.spec, api-token.guard.spec, pedido-historico.controller.spec; clienteLookup/wholesaleAuth y E2E de acceso |
| V2      | wg-catalogo.mapper/service, stk-item controller, SeoService, proyección comercial de ColorsService               | fetchProducts, fetchCatalogFacets, catalogFacets, ProductPage/ProductsPage                        | wg-catalogo.spec, stk-item.wg-http.spec; wholesaleCatalog/catalogFacets/productVariants                                        |
| V3      | MapsService, DeliveryConfigService, LecturasEnvioERP WG; nuevos checkout-wg-cotizacion.service.ts y contratos V2 | CheckoutAdress, shippingQuote.ts, orderAddress.ts, Checkout y adaptador de precios exactos        | maps.service.spec, delivery-config.service.spec, orderAddress/shippingQuote/orderPricing y E2E de pin/gratuidad                |
| V4      | checkout-wg-intento.service/entity, outbox service/worker; nuevo checkout-wg.controller.ts y módulo aislado      | Checkout, api.ts o cliente checkoutWgApi.ts propuesto, CartContext/PaymentCallback para recuperar | checkout-wg.spec, integración MySQL preparada y nuevos tests HTTP/E2E de idempotencia                                          |
| V5      | adaptadores Nave/COBRO, PedidoService, dispatcher, proyección y contrato D2.1; adjunto privado                   | PaymentCallback, Checkout y componente de adjunto sólo cuando se implemente                       | nave-payment-wg.mapper/outbox y tests de recuperación; E2E con sandbox, nunca proveedor real por omisión                       |
| V6      | erp-write-policy/guard/data-source, erp.config, cron NG y controller mínimo de estado                            | App.tsx/Checkout y estado global mínimo de mantenimiento                                          | erp-cutover/erp-write-http/ng-release y E2E con POST directo/cron/avisos                                                       |
| V7      | Sólo correcciones aprobadas del ensayo y evidencia sanitaria                                                     | Igual, sin mejoras nuevas                                                                         | Matriz de 15 casos y regresión completa de ambos repositorios                                                                  |

No extraer hooks/servicios genéricos salvo que eviten duplicar coordinación real. Los contratos
compartidos pueden ser fixtures JSON/esquemas de la API con tests de ambos repositorios, sin crear
un paquete nuevo innecesario. Cualquier nueva ruta necesita su prueba consumidor→handler, no sólo
tests del mapper aislado. No asignar líneas a archivos propuestos que aún no existen.

Camino crítico: **V1 + datos V2 → V3 → V4 → V5 → V6 → V7**. V4 puede preparar persistencia/mocks
en paralelo con V3, pero no enviar ALTA comercial sin presupuesto final. La reserva de retiro controlada
puede ensayarse antes que shipping si falta masa/tarifa, dejando explícita esa aceptación parcial.

En paralelo: preguntas WG/Nave y revisión de campos por GET; diseño de UI de estados y cartel contra
mocks; pruebas nativas de persistencia aislada y contratos; documentación operativa. No paralelizar
dos coordinadores que creen reservas para el mismo intento ni rotación sin migrar consumidores.

| Fecha / hito    | Resultado exigido                                                                                     | Si falta                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 14/12           | Cerrar/revisar este contrato y decisiones críticas; preparar alcance vertical autorizado              | No implementar por inferencia ni repetir auditoría precommit desde cero                     |
| 15/12           | Reserva checkout PRUEBA antes del pago y hoja preliminar con flags reales; casos críticos 1/2/7/10/11 | Informar qué no funciona y evidencia parcial. Estado COTIZADO/mock no cumple reserva remota |
| Desde 16/12     | Freeze solicitado por Federico                                                                        | Acordar expresamente correcciones necesarias para ensayo del 19; no asumir excepción        |
| 19/12 15:00     | Ensayo general con los 15 casos, envío/retiro y seguridad                                             | Fallos críticos bloquean aceptación y activación, aunque el local siga preparando WG        |
| 28/12           | Control final previsto en prompt                                                                      | Verificar artefacto/permisos/secretos/soporte sin cambios nuevos no aprobados               |
| 31/12 14:15     | Mantenimiento efectivo tras cierre local 14:00                                                        | Backend manda; no esperar sólo cartel visual                                                |
| 1/1 o 2/1 09:35 | Apertura, fecha por confirmar                                                                         | Mantener cierre hasta confirmación escrita y gates superados                                |

Hoy es 14/12 y faltan integraciones sustanciales: no se promete cumplir mañana sólo por planificarlo.
Bloqueantes de negocio/externos: peso y servicios reales, redondeo/IVA/moneda, reglas Nave de intención
tardía, fuente de autorización administrativa/contexto invitado y reapertura. Bloqueantes técnicos:
reserva no conectada, filtros de COBRO, readonly/avisos, sincronización/adjunto y ausencia de ensayo nativo.
La auditoría precommit agrega lint/TypeScript y prepare.ps1; se retoman al cerrar este plan, sin
convertirlos en nuevas entregas de alcance comercial. Antes de publicar, deben resolverse/aceptarse
formalmente los gates de calidad y corregirse las credenciales expuestas.

## 16. Pruebas y criterios de aceptación verificables

Evidencia previa del 13/12: 969 backend aprobadas con 43 omitidas, 55 herramientas offline y 219 frontend
aprobadas. TypeScript backend OK; frontend tiene ocho errores y lint falla en ambos. No se ejecutó
hoy la suite ni se obtuvo resultado nuevo real WG. Guía nativa: checkout-wg-etapa-1-mysql-prueba.md;
no se ejecuta aquí, ni sus CREATE/GRANT. No confundir MySQL real de fixtures con respuestas reales WG.

| N.º | Caso solicitado            | Resultado de aceptación / evidencia necesaria                                                                             | Entregas |
| --- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | `/yo`                      | CA válida, nombre tienda-prueba/permisos/origen; entorno documentado, sin token en evidencia                              | V2/V7    |
| 2   | Nave                       | Confirmar→reserva 15 min remotos→intención sandbox→factura/cobro débito y crédito, total exacto                           | V3–V5    |
| 3   | Mismo pago dos veces       | Duplicado secuencial/simultáneo y tras reinicio: una operación financiera y venta                                         | V4/V5    |
| 4   | Transferencia              | 20 min, archivo válido, pagoAVerificar no pagado, posterior cobro local y estado reflejado                                | V3/V5    |
| 5   | Pago sin pedido            | COBRO llega, 404 pagoGuardado visible al local; alta autorizada posterior aplica sólo una vez                             | V5       |
| 6   | Cancelación/vencimiento    | Impago libera; pagado no entregado NC; carrito recuperable al vencer; cobro local no se cancela automático; NC≠devolución | V4/V5    |
| 7   | Sin stock                  | Rechazo antes de pagar, sin enlace/instrucción ni reserva parcial                                                         | V2/V4    |
| 8   | Envío y retiro             | Servicio/costo/transporte correcto y no duplicado; retiro sin domicilio; pin final y gratuidad correctos                  | V3/V5    |
| 9   | Cuenta ERP readonly        | Cero escrituras comerciales, 423 acordado; registro y avisos continúan; log no aborta venta; reconexión                   | V1/V6    |
| 10  | WG no responde             | Nunca paga sin reserva; persiste incertidumbre y recupera misma operación sin duplicar                                    | V4/V5    |
| 11  | Flags apagados             | NG equivalente, sin HTTP WG de escritura/despacho; transferencias aprobadas sin tocar stock                               | Todas    |
| 12  | Histórico GET              | ID autorizado en PRUEBA, caminoViejo=true/factura vigente/saldo; sólo lectura, conserva NG                                | V5/V7    |
| 13  | Rechazo cancelar histórico | POST autorizado sobre dato de ensayo: 404 caminoViejo, sin write. Es POST aunque se espere rechazo                        | V5/V7    |
| 14  | pagoNoCubre                | Faltante >$49, 422/pagoGuardado, fondos visibles en revisión, sin retry o aprobación falsos                               | V5       |
| 15  | 503 ocupado                | Caso coordinado/inyección permitida, mismo cuerpo e identidad después de Retry-After, sin duplicado                       | V4/V5    |

Para cada caso: fecha/operador, build backend/frontend y migraciones de ensayo, ciclo de PRUEBA,
externalId test-... para alta, operación anonimizada, estado/código/campos necesarios sanitarios,
tiempos, efecto observado en WG, resultado PASS/FAIL/BLOQUEADO y responsable del seguimiento.
Origen de evidencia explícito REAL_HTTP / MOCK_LOCAL / REVISION_CODIGO. No cuerpos completos de
clientes ni tokens en el informe/Git. GET histórico sólo con datos autorizados; no usar personas reales
para ejecutar rechazo por comodidad. Autorización GET no autoriza todos los POST ni pagos sandbox/reales.

Además de los quince casos:

- Seguridad: secreto viejo denegado, ownership con ID ajeno y contexto revocado, CUIT sin privados,
  sesión mayorista/regular/anónima, CSRF y logs sin PII.
- Maps/envío: pin movido a otra zona, s/n, metros/localización decimal, km frontera n±0,5,
  9,999/10/10,001 kg, variante/peso desconocidos, tarifa cambiada, Maps caído y respuesta vieja.
- Persistencia nativa: UNIQUE y locks entre procesos, DECIMAL exacto, rollback/reinicio, deadlock,
  pérdida de respuesta/COMMIT; no reiniciar un MySQL compartido para simularlo.
- Pagos: identidad/importe/moneda/tarjeta cruzados, enlace viejo cobrado después de otro intento,
  webhook sin pedido, COBRO reconocido pero commit local fallido, local X→B y saldo sin atribución.
- UI: conservar selección ante vencimiento/timeout, no success por callback/URL, formato sin centavos
  constante, revisión/pago a verificar y estado antiguo claramente marcados.

No probar cerca de la recopia 07:30. Si se renueva WG en medio del lote, detenerlo y separar evidencia:
back local puede conservar operaciones de un pedido ya borrado en PRUEBA. El 404 de otro día no autoriza
recrear/cobrar. No mezclar el stock de esa copia con producción para declarar discordancia.

## 17. Hoja preliminar de activación y reversión

**No ejecutable con el código actual.** La siguiente tabla expresa configuración objetivo después de
V1–V7; no instruye a cambiar env ni reiniciar. Secretos privados se mantienen fuera del documento.

| Fase                                       | API                                               | Lecturas                                        | Despacho                                                  | ERP readonly                      | Mantenimiento                | Pausa                               |
| ------------------------------------------ | ------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------- | --------------------------------- | ---------------------------- | ----------------------------------- |
| Producción NG hasta corte                  | false                                             | false según composición actual no activada aquí | false                                                     | Valor operativo actual, sin tocar | false en operación normal    | false                               |
| Catálogo test disponible hoy               | false                                             | true                                            | false                                                     | true                              | true recomendado             | false                               |
| Ensayo checkout futuro validado            | true                                              | true                                            | true                                                      | true                              | false sólo ensayo autorizado | false                               |
| Cierre 31/12 14:15                         | Camino vigente no se cambia por sí solo al cerrar | Lectura aprobada disponible                     | Sólo financieros elegibles según diseño V6; no ALTA nueva | true                              | true                         | false, no aceptar pedidos nocturnos |
| Activación WG con mantenimiento aún puesto | true                                              | true                                            | true tras prueba de elegibilidad V6                       | true                              | true                         | false                               |
| Apertura pública autorizada                | true                                              | true                                            | true                                                      | true                              | false                        | false                               |

Ensayo APP_ENV=test; CA/llave PRUEBA; usuarios propios de DB aislada y puertos diferentes a producción.
No usar el modo catálogo actual para intentar checkout: sus guards lo prohíben hasta V4.
API false no desactiva lecturas/worker por sí sola; la hoja final tendrá verificaciones por operación.
Para régimen WG/corte, PEDIDO_TRANSFER_APPROVAL_ENABLED=false y
STOCK_RESERVA_RECONCILIATION_ENABLED=false; barrera ERP sigue siendo defensa final de cron NG.

### Orden manual a validar con Federico

1. Antes del corte: artefactos identificados, migraciones back aprobadas/probadas y rollback documentado;
   credenciales expuestas resueltas; pruebas completas y soporte confirmado. La ejecución requiere autorización aparte.
2. 31/12 14:15: poner mantenimiento backend+frontend; verificar con request directo sintético que no
   crea pedido/intención y que catálogo/registro/avisos/recepción durable de pagos siguen según regla.
3. Equipo local aplica permisos ERP y renovación de conexiones según procedimiento acordado; operador
   verifica reconexión y ausencia de writes comerciales. No hay ajustes propios a stock_reserva viejo.
4. Fecha de apertura **por confirmar**: configurar privadamente llave real limitada a listas aprobadas,
   CA y destinos; verificar `/yo`. Comprobar versión y combinaciones de flags antes de reiniciar.
5. Con mantenimiento aún activo, ejecutar smoke financiero real **sólo si Federico lo autoriza**:
   pedido controlado y pequeño, reserva/cobro/documentos y cancelación/NC, sin bypass secreto de mantenimiento.
   Si requiere habilitar compras, procedimiento de ventana aislada/permitida debe diseñarse y aprobarse;
   no introducir una cabecera administrativa enviada desde navegador para saltar el cartel.
6. Abrir al público únicamente tras resultado correcto y aprobación expresa. Vigilar 401/403/429,
   operaciones inciertas/REVISION y diferencias financieras sin registrar PII.
7. Preparar desconexión temporal de base para renumeración del 3/1 si Federico confirma fecha/horario;
   no programarla ni asumir efecto sobre WG/consulta sin coordinación.

### Reversión

No hay rollback automático a NG ni selectivo por error de pedido. Si WG falla: primero mantenimiento,
conservar eventos/operaciones y reconciliar dinero. Federico decide si se vuelve globalmente al camino
NG para **pedidos nuevos**; los WG abiertos se resuelven con el local y no se reenvían por NG.
Rehabilitar permisos ERP/depósito NG es operación del equipo responsable, no sólo apagar API.
Desactivar despacho/lecturas de la composición que se revierta, comprobar flags y no borrar outbox.
No revertir esquema borrando intentos/pagos inciertos; FK/triggers/proyección requieren revisión de
compatibilidad del código anterior. Fuente histórica de rollback no sustituye un ensayo actual.

**Contradicción pendiente:** Word 12/12 §2 dice hasta **2/1 09:35**, pero el mismo párrafo y “Fechas”
dicen **1/1 09:35**; prompt 09/12 dice 1/1. Solicitar una fecha escrita y distinguir smoke de apertura.
Inicio 31/12 14:15 sí está confirmado. Sin aclaración y gates, mantener mantenimiento/no cobrar;
la disponibilidad de Gabriel la confirma Gabriel, no este plan.

## 18. Preguntas indispensables pendientes

| Destinatario       | Pregunta / decisión                                                                                                                                     | Qué desbloquea                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Federico           | ¿Apertura/smoke el 1/1 o 2/1 a las 09:35? ¿Quién acompaña y autoriza?                                                                                   | Hoja final, sin reapertura automática                                     |
| Gabriel/Federico   | Facilitar Word Temas 09/12: B1, B2, B3, B4, B5, B6, B7, B8, B9, B10 y B11 siguen sin enunciado disponible. ¿Qué se esperaba en secciones omitidas 8–10? | Completar respuestas exactas, sin renumerar P1–P19                        |
| Federico/WG        | Campos reales de peso/marca/material/línea/origen/atributos/HEX y activos de imagen autorizados                                                         | Catálogo completo, descuentos y shipping sin extracción NG predeterminada |
| Federico/WG        | Listas de llave de prueba/real (minorista, mayorista, fiscal), moneda/IVA y redondeo por renglón                                                        | Presupuesto único y privilegios mínimos                                   |
| Federico/WG        | SKU servicio, transporte, prioridad ENV vs zona, nominal +$1000 y ajuste -100/costo cero                                                                | Representación de entrega no duplicada                                    |
| Federico/operación | Peso neto o embalado y fuente por SKU; política s/n/pin/cobertura y vigencia de tarifa                                                                  | Gratuidad exacta desde 10 kg                                              |
| Gabriel/Nave       | Unidad/semántica de duration_time, cancelación/consulta/idempotencia y enlace cobrable después de 15 minutos                                            | Evitar dos compras pagadas; no basta vencer WG                            |
| Gabriel/Nave       | Firma/reintentos de webhook y referencias/monto/moneda que permite verificar sandbox                                                                    | Evento financiero confiable y durable                                     |
| Federico/WG        | Ejemplos reales de pagoGuardado/pagoNoCubre/local pagado/X→B y prueba que atribuya una operación                                                        | COBRO histórico/tardío y sincronización sin inferencias por saldo         |
| Federico/WG        | Idempotencia/evidencia de consulta de comprobante/cancelación inciertos; bytes exactos de 1,5 MB; reserva pausada y su límite si lo hubiera             | Adjuntos/reintentos seguros, sin reloj inventado                          |
| Federico/Gabriel   | Cuándo admite WG COBRO durante mantenimiento y responsable de Buzón/revisión; permisos log/dm_espera                                                    | Continuidad financiera y excepción de base sin UPDATE general             |
| Gabriel/negocio    | Compra invitada, vínculo de contexto y política de importe visual sin centavos frente a cargo exacto                                                    | Seguridad y contrato de consumidor sin alterar NG por accidente           |
| Gabriel/operador   | Evidencia de despliegue 3f4d044, eliminación TEST C de PC/pendrive y tratamiento del secreto expuesto                                                   | Gate de seguridad productiva; no se presume completado                    |
| Federico           | Alcance al 15 y correcciones permitidas desde freeze del 16 para ensayo 19/12 15:00                                                                     | Calendario realista y autorización de cambios                             |

No volver a preguntar lo confirmado: llave exclusiva PRUEBA, renovación 07:30, GET MINORISTA autorizado,
máximo 500, reservar antes de pagar y expiración automática WG. No ofrecer efectivo ni Mercado Pago,
QR de cupones, WhatsApp pago o mejoras M10–M25: están fuera de alcance.

## 19. Riesgos críticos y controles de salida

| Riesgo                                                     | Comprobado o pendiente                                                   | Control verificable                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Secreto privilegiado en navegador y consulta CUIT excesiva | Comprobado en código y auditoría local; publicación actual no comprobada | DTO/permisos/contexto + retirada/rotación; pruebas token viejo y ausencia de datos privados |
| Otro cliente por GET pedido con READ                       | Comprobado: sin owner check y consumidor callback                        | DTO propio, identidad/contexto y pruebas IDs ajenos; mantener histórico cerrado             |
| Cobro sin reserva o duplicado por error de red             | Checkout WG aún no conectado; riesgo al integrarlo                       | Lease/operación única y prueba remota reservado antes de acción de pago                     |
| Cobro histórico retenido sólo localmente                   | Incompatibilidad actual comprobada                                       | Eliminar filtros comerciales del aviso financiero, ACK de pagoGuardado visible al local     |
| Link Nave antiguo todavía cobrable                         | Contrato pendiente, no afirmar que ocurre ni que no ocurre               | Sandbox/documentación/cancelación o restricción de nueva intención hasta reconciliar        |
| Dirección/pin/zona no coinciden y tarifa manipulable       | Pérdida de pin y confianza en distancia comprobadas                      | Ruta backend + snapshot/revisión/quote, pruebas marcador/zonas                              |
| Doble envío, peso cero por ausencia o importe redondeado   | Fuentes y cálculos actuales distintos; no resultado real afirmado        | Fuente autorizada, enteros, un servicio, impuesto/cupón acordados y total al centavo        |
| Cambiar flags derriba tienda o no detiene despacho         | Comprobado en configuración/worker                                       | Composición validada, matriz por operación y smoke antes de abrir                           |
| Corte bloquea avisos/registro o descarta dinero            | dm_espera y worker incompatibles hoy; back sigue permitido               | Excepciones y gate financiero; ensayo readonly y webhook durante cierre                     |
| Prototipos/mocks declarados producción lista               | Persistencia nativa/aceptación reales pendientes                         | Evidencia tipada, SQL manual y firma de aceptación; sin aceptación parcial disfrazada       |

Ningún riesgo se resuelve sólo escribiendo este plan. Antes de cambiar producción se requiere
autorización explícita, artefacto identificable y evidencia del control, no sólo que la suite pase.

## 20. Próximos cinco pasos concretos de implementación (después de revisar este plan)

1. **V1, consumidor seguro de extremo a extremo.** Acordar contexto invitado/Clerk y DTO CUIT/pedido;
   cambiar guards/proyecciones backend y api.ts/Checkout/CheckoutAdress/PaymentCallback correspondientes.
   Probar compra NG y mayorista existentes, ID ajeno, campos privados ausentes y secretos viejos denegados.
   La operación de rotación/publicación se autoriza aparte; no expandir a otra auditoría Git ahora.
2. **V2, catálogo mínimo consistente y datos imprescindibles.** Ejecutar después sólo el GET autorizado
   por procedimiento manual y completar matriz de campos/cohorte; integrar DTO/facetas/colores/SEO con
   fuentes aprobadas. Si falta peso/servicio, pedirlo a WG, no exportar NG. Aceptar UI de cohorte antes
   de usar sus SKU para un presupuesto. Resolver TypeScript pertinente como gate previo al cambio publicado.
3. **V3, presupuesto final de retiro/envío.** Implementar contrato §8, pin final hasta back, ruta/metraje,
   peso/umbral y tarifa exactos; adaptar confirmación e invalidación React manteniendo formatPrice.
   Aprobar tests de manipulación, 10 kg, s/n/Maps fallido y servicio único, sin tocar contrato NG.
4. **V4, intento ampliado y reserva.** Probar MySQL 8.0.46 real descartable con la guía, versionar huella
   e integrar intento+operación ALTA atómicos; exponer create/get propios y UI de estados. Después,
   escritura PRUEBA sólo autorizada: una reserva para doble clic/retry, ningún pago si no está vigente.
5. **V5, cerrar el recorrido financiero.** Persistir/reconciliar intención Nave, habilitar transferencia
   tras reserva, verificar webhook y enviar COBRO incluso histórico/tardío; completar adjunto/sync/cancelación
   necesarios para aceptación. Probar duplicado, pagoGuardado/pagoNoCubre/503 y visibilidad local.
   Seguir con V6–V7, sin activar checkout público hasta superar mantenimiento y ensayo general.

Estos pasos están ordenados por dependencia y no están autorizados para ejecutar por esta entrega.
Si el objetivo del 15/12 queda parcial, informar esa condición; el camino seguro es continuar ensayo
aislado y mantener NG actual, no activar flags para cumplir una fecha sin reserva/pagos verificados.
