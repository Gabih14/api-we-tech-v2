# E1-1: AdaptadorERP por delegacion a Nacional Gestion

## Alcance y configuracion

E1-1 introduce una frontera interna para pedidos, operaciones de stock, catalogo
y SEO. No implementa WG ni cambia las reglas de negocio existentes.

WG_API_ACTIVA es false por defecto. Ausente, false o "false" seleccionan NG.
Se admiten mayusculas y espacios alrededor de los valores de texto.
true impide el arranque con un error explicito: el adaptador WG no esta
implementado. Un valor distinto de true/false tambien se rechaza.
No hacen falta URL ni token WG y no se agregan llamadas HTTP a WG.
No se modifica ningun archivo .env.

AppModule usa validateErpConfig en ConfigModule.forRoot, antes de inicializar
los providers de conexiones y el scheduler. erpProvider valida tambien la
seleccion cuando ErpModule se utiliza por separado; no hace fallback silencioso.

## Arquitectura

AdaptadorERP es una clase abstracta y el token de inyeccion de Nest.
ErpModule registra una unica instancia de NgErpAdapter y exporta el contrato.

Direccion de dependencias:

    PedidoService / PedidoExpirationService / controladores de catalogo y stock / SEO
      -> AdaptadorERP
      -> NgErpAdapter
      -> servicios existentes de NG

StkItemDataModule y StkExistenciaDataModule registran los servicios y repositorios
existentes sin importar ErpModule. Los modulos originales conservan sus
controladores y reexportan los servicios mediante esos modulos de datos.
Esto permite que sus controladores consuman el adaptador sin introducir ciclos
ni duplicar instancias de los servicios.

NgErpAdapter no importa PedidoModule ni inyecta PedidoService. Recibe los datos
del pedido como argumentos. PedidoService conserva los estados, calculos,
verificacion NAVE, orden de operaciones, compensaciones y notificaciones.

Las dos consultas directas de productos/precios y atributos del checkout pasan
al adaptador con las mismas consultas y resultados. Los tipos del contrato
reutilizan temporalmente las firmas de los servicios actuales para mantener
compatibilidad; no constituyen un nuevo DTO publico ni una normalizacion WG.

## Correspondencia de operaciones

| Operacion del contrato | Implementacion NG |
| --- | --- |
| leerCatalogo | StkItemService.getCatalogo, incluidos filtros y mayorista |
| listarItems / leerItem | StkItemService.findAll / findOne |
| leerItemCheckout / leerIdentidadFilamento | Consultas originales extraidas de PedidoService, sin cambiar seleccion ni precedencia de atributos |
| getAtributos / getFacetasAtributos / getItemsEnviosAClientes / getCostoEnvio | Metodos homonimos de StkItemService |
| crearPedido | StkExistenciaService.reservarStockLote: reserva; no crea la cabecera local |
| liberar | StkExistenciaService.liberarStockLote |
| confirmarStockLote / restaurarStockConfirmadoLote | Metodos homonimos de StkExistenciaService |
| obtenerTrazabilidadReserva / reconciliarReservasHuerfanas | Metodos homonimos de StkExistenciaService |
| leerExistencias / leerExistencia | StkExistenciaService.findAll / findOne |
| findComprometidosConPedidos / restaurarComprometidosSinPedido | Metodos homonimos de StkExistenciaService, incluidos sus limites actuales |
| crearComprobante | VtaComprobanteService.crearDesdePedido, conservando marcarCobradoOnline |
| cancelar | VtaComprobanteService.eliminarComprobantePorPedido: solo el documento ERP; PedidoService coordina la liberacion y la cabecera |
| registrarCobro | CobrosService.cobrarFactura |
| tieneCobroFactura / tieneCobroFacturaDelPedido | Consultas originales de CobrosService |
| resolverContactoCheckout / actualizarContactoCheckout / ocultarContactoCheckout / saveDireccionLink | Metodos homonimos de VtaClienteService |

Comprobantes, cobros y asientos siguen usando los servicios originales sin
modificarlos. Los metodos existentes permanecen disponibles para otros modulos.
Los CRUD administrativos directos de tablas no se convierten en operaciones
genericas de ERP. E1-1 tampoco migra todos los accesos SQL de otros modulos,
por ejemplo lista de espera y configuracion de envios.

## Comportamiento conservado

- NG muestra cantidad. No se le atribuye el calculo cantidad - comprometido.
- El stock publicado sigue usando cantidad; no se cambia su agregacion ni sus limites.
- Crear pedidos online o por transferencia sigue reduciendo cantidad y aumentando comprometido.
- Aprobar una transferencia por el camino habitual no mueve stock.
- La conciliacion sigue omitiendo transferencias APROBADO y APROBADO_MANUAL.
- NAVE conserva su verificacion HTTP, mapper, estados y orden confirmar/comprobante/cobro.
- Cancelacion, expiracion, recuperacion y compensaciones conservan sus efectos actuales.
- Recuperar una transferencia a APROBADO sigue confirmando stock: no se corrige en E1-1.
- No se modifican rutas, permisos, DTOs, respuestas, entidades, esquemas ni migraciones.

## Pendientes de E1-2 y E1-3

E1-2:
- Implementar el adaptador HTTP WG y su configuracion, todavia bloqueados.
- Definir entradas/resultados WG compatibles con los consumidores actuales.
- Acordar consultarEstado y comprobanteVigente con el documento de integracion.
  No se publican metodos ficticios, valores por defecto ni equivalencias entre
  existencia, pertenencia, anulacion y cobro de un comprobante.
- Revisar los accesos NG fuera de esta frontera antes de habilitar WG.

E1-3:
- WG calcula disponible como cantidad - comprometido.
- Evaluar reservas que solo aumenten comprometido: NG podria seguir mostrando
  toda cantidad y el e-commerce actual tambien. Evaluar el impacto operativo
  antes de cambiar reservas o stock publicado.
- Resolver la divergencia de recuperacion de transferencias a aprobado.
- Revisar la restauracion administrativa que clasifica compromisos de
  transferencias aprobadas como sobrantes y no sincroniza stock_reserva.
- Revisar concurrencia de webhooks, idempotencia de compensaciones y caidas
  entre las conexiones back y NG.
- Verificar movimientos externos de NG y cierre de reservas persistentes.
- Reconciliar la documentacion historica de stock con las excepciones actuales.

Estos pendientes no se implementan ni se corrigen como parte de E1-1.

## Archivos

Creados:
- src/erp/adaptador-erp.ts
- src/erp/erp.config.ts
- src/erp/erp.provider.ts
- src/erp/erp.module.ts
- src/erp/ng-erp.adapter.ts
- src/erp/erp.config.spec.ts
- src/erp/erp.provider.spec.ts
- src/erp/ng-erp.adapter.spec.ts
- src/erp/erp.module.spec.ts
- src/erp/erp-startup.spec.ts
- src/erp/erp-stock.regression.spec.ts
- src/stk-item/stk-item-data.module.ts
- src/stk-existencia/stk-existencia-data.module.ts
- docs/erp-e1-1.md

Modificados:
- src/app.module.ts
- src/pedido/pedido.module.ts
- src/pedido/pedido.service.ts
- src/pedido/pedido-expiration.service.ts
- src/pedido/pedido.service.spec.ts
- src/pedido/pedido-recuperacion.spec.ts
- src/pedido/pedido-expiration.service.spec.ts
- src/stk-item/stk-item.module.ts
- src/stk-item/stk-item.controller.ts
- src/stk-existencia/stk-existencia.module.ts
- src/stk-existencia/stk-existencia.controller.ts
- src/seo/seo.module.ts
- src/seo/seo.service.ts
- src/seo/seo.service.spec.ts

La nota previa de docs/stock-por-medio-de-pago.md se conserva sin modificaciones
adicionales y queda fuera del diff exclusivo E1-1.

## Validacion

La base anterior a E1-1 paso 46 suites y 513 pruebas unitarias.
Las pruebas de pedidos, recuperacion y expiracion conservan sus mocks y
aserciones existentes; ahora ejercitan la delegacion mediante NgErpAdapter real.
Se agregan pruebas de configuracion, provider, argumentos/resultados/errores,
lecturas de checkout, NAVE aprobado, recuperacion y conciliacion.

El grafo real de modulos afectados se compila con conexiones y repositorios
simulados y servicios externos reemplazados. La prueba de arranque usa AppModule
en un proceso aislado con inicializacion de DataSource interceptada: WG=true
debe fallar con cero conexiones y sin iniciar cron.

No ejecutar test/app.e2e-spec.ts contra la configuracion real: importa AppModule
sin reemplazar las conexiones. Build y pruebas unitarias no prueban el
comportamiento externo de NG en produccion.

Resultados finales:
- pnpm build: correcto.
- pnpm test -- --runInBand --silent: 52 suites, 571 pruebas correctas.
- E2E aislado test/rate-limit.e2e-spec.ts: 1 suite, 3 pruebas correctas.
- git diff --check: sin errores.
- Comparacion de los cuerpos de 62 metodos conservados de PedidoService:
  sin diferencias fuera de las sustituciones de acceso al adaptador.

No se ejecutaron migraciones, escrituras contra bases reales, push ni deploy.
Los resultados de NG son compatibles en las pruebas con mocks; no se realizo
una prueba de compra o cobro en produccion.
