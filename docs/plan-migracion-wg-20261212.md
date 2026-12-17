# NG → WG: cumplimiento y plan actualizado al 12/12/2026

> Ampliación Full Stack del 13/12/2026: [dirección confirmada y cotización de envío](checkout-wg-direcciones-envios-contrato-y-plan.md).
> Incorpora auditoría React/NestJS, contrato interno propuesto, tarifa y gratuidad validadas por backend,
> pin final, invalidación por carrito/dirección y pruebas de fronteras. Es propuesta sin implementación.
> Para los pasos 3–6 del plan y la aceptación 8, esa ampliación es una dependencia explícita:
> no basta migrar el catálogo para dejar de leer tarifas NG. La fuente de peso/servicio WG debe confirmarse.

**Conclusión: no está listo el checkout WG para aceptación ni para activación.** Hay infraestructura
local aprovechable y controles de corte, pero faltan reserva integrada antes del pago, salida efectiva
de cobros históricos/tardíos, seguridad del navegador y sincronización mínima. La prioridad pasa de
completar etapas internas a demostrar las 13 pruebas y los casos `pagoNoCubre` y `503 ocupado`.

Esta revisión sólo actualiza documentación. No cambia código, flags, bases ni configuraciones.
No se consultaron producción, WG, Nave o Clerk; no hubo migraciones, pagos, commits, push ni deploy.
La referencia de código es HEAD `3f4d044` más los cambios locales, incluidos catálogo y primera etapa
del intento de checkout. **HEAD local no demuestra versión publicada.**

## 1. Fuentes y precedencia

Leído completo el Word **«20261212 - Gabriel - Respuestas y pedidos.docx»**:
`NG a WG/Docs del local/3/`, 38 párrafos no vacíos, incluidos título y encabezados,
en una extracción de 41 líneas con marcadores de partes; sin contenido adicional de notas al pie/finales.
La comparación es de contenido OOXML, incluyendo párrafos dentro de tablas; no una auditoría visual del Word.
SHA256 del archivo: `9a85aaaef93868bdd2815d930a0bfeaab75e88a1ec80103165e072ab557f0be0`.

Contrastado con:

- «20261209 - Gabriel - Respuesta al informe de avance.docx», completo.
- «20261209 - Gabriel - Prompt para su IA.md», especialmente contratos §3, preguntas P1–P19,
  aceptación T1, tareas T2–T6 y corte §7.
- Los dos Word del 07/12: «Prueba de la tienda con WeTECH Gestión» y «Pedidos de antes del cambio».
- [Mapa de checkout NG](checkout-ng-wg-mapa-y-plan.md), [intentos WG](checkout-wg-etapa-1-intentos.md),
  [seguridad de históricos](seguridad-historicos-d1.md) y código actual de ambos repositorios.

Prevalece el 12/12 en decisiones que corrige expresamente. La respuesta del 09/12 ya corregía `/cobro`
histórico a `404 + detalle.pagoGuardado:true`: no confundirlo con rechazo `caminoViejo` de liberar/cancelar.
El documento del 12/12 contiene una contradicción de reapertura que **no puede resolverse por precedencia**.
Sus instrucciones son especificación para planificar; no autorizan ejecutar operaciones en esta sesión.

**Fuente faltante:** no se localizó el Word «Temas» del 09/12 con B1–B11. No está entre los archivos
de `Docs del local` revisados; el Word del 12/12 y la respuesta del 09/12 sólo lo referencian.
Se pidió su ubicación a Gabriel. No se reemplazan B1–B11 por P1–P19 ni por las preguntas A del Word antiguo.
También siguen faltando las secciones 8, 9 y 10 del informe que Federico dice haber recibido incompleto.

## 2. Confirmaciones y cambios de criterio

| Tema                | Decisión documental vigente                                                                                          | Efecto sobre el plan anterior                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identidad de PRUEBA | `tienda-prueba` existe sólo en WG PRUEBA; la base real no la reconoce                                                | CA/TLS válidos + `/yo` con nombre, origen y permisos esperados constituyen evidencia del entorno. No inferirlo sólo de IP/puerto ni inventar un campo `modo` en `/yo` |
| Renovación          | Copia diaria a las 07:30; catálogo/precio/stock del día anterior; escrituras de ensayo desaparecen                   | Completar cada caso en el mismo ciclo y conservar evidencia antes del recambio. No comparar el stock de PRUEBA con producción de ese instante                         |
| Catálogo            | Autorizada lectura completa MINORISTA paginada; unas siete páginas de 200, máximo 500 por página                     | Ejecutar primero GET autorizado; 200 es válido y no requiere ampliarlo a 500                                                                                          |
| Límites             | 600 solicitudes/minuto por llave; evitar errores de llave repetidos y la ventana de recopia                          | El prompt distingue cupos GET/escritura; aplicar límite conservador compartido mientras se confirma su medición. No probar bloqueos a fuerza de credenciales erróneas |
| Metadatos           | No exportar NG si WG entrega lo requerido; cualquier extracción adicional requiere OK escrito                        | Suspender la exportación como prerrequisito. Los scripts de datos siguen siendo herramientas validadas con fixtures, no autorización de extracción                    |
| Pago                | POST `/api/servicio/pedidos`, `reservar:true`, medio NAVE/TRANSFERENCIA; respuesta reservada antes de habilitar pago | La cola asíncrona posterior al cobro no cumple; un intento incierto tampoco autoriza Nave ni instrucciones bancarias                                                  |
| Vencimientos        | WG vence sus reservas; 15 minutos Nave, 20 transferencia; mostrar campos remotos                                     | No agregar un cron local que libere WG por calcular plazos propios. Un plazo local de lease/cotización no es una reserva WG                                           |
| Históricos          | No reenviar altas ni liberar viejas reservas; sí enviar cobros, incluidos tardíos, por `/cobro`                      | Conservar `erp_camino=NG` como procedencia; no usarlo para impedir el aviso financiero a WG tras el corte                                                             |
| Rollback            | Sólo global para pedidos nuevos, por decisión de Federico si WG falla completamente                                  | Sin fallback NG por pedido, ni marca temporal de corte como requisito nuevo. Preservar trazabilidad por pedido                                                        |
| Base propia         | Registro de tienda y avisos deben poder guardar con ERP sólo lectura                                                 | Hay incompatibilidad concreta en `dm_espera`; resolver antes de afirmar que los permisos propuestos alcanzan                                                          |
| Corte               | Cierre local 31/12 14:00; bloqueo tienda desde 14:15                                                                 | Retirar referencias a corte nocturno/C desconocida; reapertura pendiente por contradicción 1/1–2/1                                                                    |

## 3. Matriz de cumplimiento frente al código

Clasificación: **IP** implementado y probado localmente; **IR** implementado pendiente de prueba real;
**P** parcial; **NI** no implementado; **INC** incompatible con el requisito. IP no significa producción validada.
Las evidencias `archivo:línea` corresponden al árbol local revisado.

| Requisito                                                          | Estado                             | Evidencia / pruebas                                                                                       | Falta o bloqueo                                                                                                                                                            |
| ------------------------------------------------------------------ | ---------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CA/TLS, token sólo backend para WG, sin redirects                  | IR                                 | `src/erp/wg/wg-api.client.ts:107`, `:138`, `:173`; `wg-http.spec.ts`                                      | Verificación real de artefacto y manejo privado; no exponer respuestas completas                                                                                           |
| `/yo` identifica PRUEBA                                            | IR                                 | Cliente/herramientas existentes; validación documental del 12/12                                          | Federico refiere primera conexión y la guía registra resultados aportados por Gabriel. Esta revisión no posee nueva evidencia HTTP verificable ni ejecutó GET              |
| MINORISTA completa paginada                                        | IR                                 | `wg-catalogo.service.ts:15`, `:145`; `wg-api.client.ts:82`; mocks `wg-catalogo.spec.ts`                   | Obtener evidencia completa; validar total/SKU/moneda/stock en un ciclo. Cap local 200 cumple máximo remoto 500                                                             |
| Catálogo sin dependencia innecesaria NG                            | P                                  | `wg-catalogo.service.ts:62`; `wg-catalogo.mapper.ts:16`, `:118`                                           | Aún llama `ng.leerCatalogo` y enumera sus productos. SKU sólo WG puede no aparecer; falla NG puede inutilizar el ensamblado. Auditar datos WG antes de decidir alternativa |
| Datos WG de grupo/familia/grupoWeb                                 | P                                  | DTO local `ItemCatalogoWg` en `wg-catalogo.mapper.ts:16` conserva sólo un subconjunto                     | Hay campos documentados que el mapper descarta; no confundir “no consumido” con “WG no lo ofrece”                                                                          |
| Cotización exacta                                                  | P                                  | `checkout-wg.quote.ts:58`, `:111`, `:120`; 57 tests de etapa                                              | MINORISTA productos sin ajustes con BigInt; no presupuesto final fiscal/envío/cupón listo para pagar                                                                       |
| Intento persistente y clave estable                                | IP                                 | `checkout-wg-intento.service.ts:52`, `:70`, `:327`; entidad y migración 20261212                          | Mocks prueban reglas. Tabla aún no aplicada ni concurrencia nativa validada; sin API/identidad del consumidor conectadas                                                   |
| Reserva antes de pago                                              | NI en checkout; P interno          | `pedido.service.ts:130`, `:142`, `:590`; `erp-resolver.service.ts:10`; intento local `iniciarReserva`     | Checkout público sigue NG. Estado/permiso interno no envía POST a WG ni constituye reserva                                                                                 |
| Nave/transferencia bloqueados sin reserva WG                       | IP interno; NI extremo a extremo   | `checkout-wg-intento.service.ts:279`; pruebas de ambos medios                                             | Falta adaptar checkout/cliente y proveedores; ningún enlace ni instrucción real se genera en esta etapa                                                                    |
| Activación por flags reales                                        | INC                                | `erp.config.ts:23`; `erp-write-policy.ts:32`; catálogo exige APP_ENV=test y ERP bloqueado                 | `WG_API_ACTIVA=true` impide arrancar. Además lecturas WG activas bloquean compras. No apagar estas barreras antes de implementar ruta segura                               |
| Despacho persistente/idempotente                                   | IR / P                             | `outbox/erp-outbox.worker.ts:25`, `:35`; `erp-outbox.service.ts:160`; pruebas outbox                      | ALTA/COBRO existentes, sin puente al intento. No usar ALTA diferida como permiso para cobrar                                                                               |
| Pago duplicado y resultado ambiguo                                 | P                                  | UNIQUE/leases de outbox; estados inciertos del intento; mappers de Nave WG                                | Sin integración WG/Nave real; falta demostrar operación remota única y pérdida de respuesta sin doble cobro                                                                |
| Pagos tardíos/históricos llegan a WG                               | INC                                | `wg/wg-erp.adapter.ts:33`, `:48`; `pedido.service.ts:940`, `:1308`; outbox `:298`, `:425`                 | Preconsulta rechaza histórico y 404 antes de POST cobro; REVISION local no despacha y selección se limita a WG                                                             |
| Interpretar pagoGuardado/pagoNoCubre                               | P                                  | `wg-api-error.ts:44`, `:56`; `wg-d2.mapper.ts`; worker `:173`                                             | Clasificación existe, falta estado/aviso visible para local y UI; no tratar 404 pagoGuardado como cobro perdido ni reenviarlo indefinidamente                              |
| 503 ocupado / Retry-After                                          | IR / P                             | `wg-api-error.ts:65`; worker `:194`; mocks                                                                | Comprobar mismo cuerpo/operación en flujo integrado. Separar 429 de cupo de bloqueo por llave inválida; hoy sin Retry-After worker espera 15 min para ambos                |
| Comprobante de transferencia                                       | NI                                 | Contrato documentado; sin método HTTP de adjunto en `wg-api.client.ts`                                    | Endpoint interno autorizado, validación de archivo/pertenencia, traslado seguro y estado pagoAVerificar; no equivale a cobrado                                             |
| Liberar/cancelar                                                   | NI despacho; IP contratos          | D2.1 `wg-d2-contracts.ts`, `wg-d2.mapper.ts`; mocks                                                       | Integración persistente mínima, concurrencia con cobros y revisión humana; NC no prueba devolución de dinero                                                               |
| Sincronización estado/saldo/factura vigente/cobro local            | P                                  | D2.1, proyección dormida `src/erp/proyeccion/`                                                            | Contratos y almacenamiento local no sincronizan automáticamente ni actualizan UI/avisos; no ampliar D2 por fuera de necesidades de aceptación                              |
| Históricos sólo lectura y sin re-ALTA                              | IP local                           | `pedido-historico.service.ts:21`; pruebas; mapper D2                                                      | Ruta externa bloqueada; pruebas 12/13 pueden usar herramienta backend privada, no reabrir endpoint para ensayar                                                            |
| Mantenimiento rechaza compra directa                               | IP local / IR operativo            | `erp-write-policy.ts:32`, `pedido.service.ts:130`, `:708`; tests corte                                    | No certifica flags publicados ni rechazo real de la versión desplegada                                                                                                     |
| Cartel React efectivo                                              | NI verificado                      | Búsqueda de TIENDA_MANTENIMIENTO/texto acordado en Web-WeTECH sin implementación encontrada               | Mostrar mensaje exacto, permitir catálogo, bloquear confirmación y recuperar carrito; backend mantiene autoridad                                                           |
| Bloqueo ERP en servicios/cron/SQL                                  | IP local / IR operativo            | `erp-data-source.ts:10`, `:32`; `erp-write.guard.ts:9`; `pedido-expiration.service.ts:35`, `:149`, `:209` | MySQL con permisos reales y reconexión pendiente; retorna **503**, requisito pide **423**                                                                                  |
| Excepciones INSERT log y dm_espera                                 | INC                                | Barrera SQL sólo admite lecturas; guard incluye `/espera`; `espera.service.ts:82`                         | Permitir excepciones acotadas por diseño y evitar UPDATE en repetidos, o acordar permisos/modelo. No habilitar escrituras ERP generales                                    |
| Registro propio con ERP readonly                                   | IP parcial / IR real               | `auth.controller.ts:17`, `ecommerce-usuarios.service.ts:28` usa `back`                                    | No confundir registro Clerk/back con modificación `vta_cliente`; probar registro y avisos completos bajo permisos efectivos                                                |
| Consulta CUIT mínima                                               | INC crítica                        | `vta_cliente.controller.ts:30`; `vta_cliente.service.ts:332`; consulta spec `:85`                         | Pública, entrega dirección/pin/observaciones; pruebas actuales lo exigen. Retirar campos y corregir expectativas                                                           |
| Llave general fuera del navegador                                  | INC crítica                        | Web `services/api.ts:13`, `:74`; `Checkout.tsx:188`, `:627`; guard backend `:23`, `:44`                   | Configuración publica un secreto si contiene API_TOKEN. Corregir consumidores/permisos y rotar después; no basta renombrar VITE ni CORS                                    |
| Arreglo 3f4d044                                                    | IP local; despliegue NO VERIFICADO | `pedido-historico.controller.ts:9`; commit, pruebas HTTP                                                  | 401 anónimo / 403 READ sin buscar pedido. Falta hash de imagen/fuente publicados y evidencia manual sanitaria                                                              |
| Formato React sin centavos                                         | IP, decisión conservada            | Web `utils/money.ts:15`                                                                                   | No modificar formatPrice. Redondeos de cálculo separados siguen pendientes de compatibilidad monetaria                                                                     |
| Cuenta/prueba TEST C eliminadas, repos privados y secretos rotados | NO VERIFICADO operativo            | Pedido expreso de Federico; no inspección de dispositivos ni plataformas                                  | Confirmación humana del archivo PC/pendrive y revisión/rotación; no asumir que 3f4d044 resuelve todo                                                                       |

## 4. Seguridad: alcance preciso y acciones mínimas propuestas

### CUIT sin autenticación

Comprobado localmente: `POST /vta-cliente/consulta` es público, con validación formal de CUIT,
throttle y no-store. `findCheckoutSummary` selecciona dirección/observaciones, busca enlace/pin y
los devuelve junto a razón social y contacto enmascarado. Limitar intentos y enmascarar mail/teléfono
no protege los otros datos. `vta_cliente.consulta.spec.ts:85` espera justamente esa exposición.

Corrección independiente prioritaria: DTO de salida mínimo explícito, no seleccionar ni buscar domicilio,
pin u observaciones para esta ruta; tests de ausencia incluso con campos cargados. Ajustar consumidor
React `Checkout.tsx:924` para no completar observaciones/dirección privadas; mantener captura manual.
La razón social/autocompletado mínimo es una decisión documentada del dueño, no acceso a ficha completa.
La existencia/no existencia por CUIT aún es observable: mantener límite y definir controles de abuso.

### Credencial compartida en Vite

Comprobado en fuentes: `VITE_API_BEARER_TOKEN` se incorpora a Authorization, incluso al checkout;
el guard sin decorador usa API_TOKEN. Ejemplos de controladores generales: `vta_cliente.controller.ts:48`,
`cnt-asiento.controller.ts`, `vta-cobro.controller.ts`, `stk-precio.controller.ts`.
Federico reporta su exposición con permisos amplios; **no se compararon los valores privados actuales**
ni se hicieron solicitudes para explotar acceso. El riesgo de configuración y el mecanismo están comprobados.

Mínimo: inventariar consumidores de navegador/panel; migrarlos a rutas de propósito acotado con identidad
Clerk verificada donde corresponda; credenciales administrativas sólo backend, sin fallback al secreto
publicado; luego revocar/rotar claves expuestas y retirar bundles/cachés antiguos por procedimiento aprobado.
No convertir todo a `public`, ni reemplazar el token general por otro VITE con el mismo poder.
Cambios de secretos/repositorios y revisión de registros requieren operación separada autorizada.

### Histórico y evidencia de producción

`3f4d044` **sólo** bloquea `GET /pedido/:externalId/erp-historico`; conserva autenticación READ y
responde 403 incondicional, sin resolver titularidad o consultar el servicio. No arregla CUIT ni tokens.
No afirmar que hay administrador autorizado: falta una fuente administrativa confiable.

Verificación posterior manual: cotejar commit/manifiesto/SHA de imagen publicados; solicitar con ID sintético
401 sin credencial y 403 con READ, mismo resultado para IDs diferentes, sin llamadas WG/back del handler.
Tokens sólo desde configuración privada, nunca en CLI/log/captura. Mantener bloqueo hasta autorización
administrativa real, no abrirlo para cumplir la prueba histórica.

El pedido de borrar el archivo de conexión TEST C y su copia en pendrive es una tarea humana pendiente;
no se borraron archivos ni se certifica su eliminación en esta revisión.

## 5. Qué necesita React y qué ofrece WG

**Todavía no está demostrado qué campos faltan en la respuesta real completa de WG.** El contrato
escrito ofrece más de lo que hoy conserva el mapper; un contrato sin un campo no prueba que el servidor
no pueda proporcionarlo. Antes de cualquier extracción NG, revisar nombres/tipos/cobertura del GET autorizado.

| Necesidad actual                                | Ofrecido documentalmente por WG                                  | Déficit comprobado / decisión mínima                                                                                                                                                                                        |
| ----------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SKU/parentesco/nombre/visibilidad               | id, padre, esPadre, descripcion, visible, discontinuado          | Consumirlos como fuente, no enumerar sólo variantes locales                                                                                                                                                                 |
| Stock y precio                                  | disponibleWeb y precios por lista/moneda, IVA/vigencia           | No usar precios/existencias NG como fallback de compra; reservar decide disponibilidad final                                                                                                                                |
| Grupo, subgrupo, familia, rubro y Grupo Web     | Campos explícitos, grupoWeb {id,nombre}, heredado                | Mapper actual descarta campos. Mapearlos primero; conservar familia para filtros React                                                                                                                                      |
| Peso neto/pesoKg y dimensiones de variante      | No hay peso/atributos detallados en el esquema resumido de items | React usa pesoKg, opciones y dimensiones; preguntar cobertura real y endpoint/campo confirmado. No inferir kg fiables del SKU/nombre                                                                                        |
| Marca/material/línea/origen/submaterial, etc.   | No hay catálogo de clases de atributo descrito                   | Hoy agrupación backend usa Marca, Material, Línea, Origen (`stk-item.service.ts:602`); pedir representación antes de diseñar almacenamiento adicional                                                                       |
| Colores, HEX y multicolor                       | No están descritos en items                                      | React lee `/colors`, opciones y atributos. Backend permite varios HEX (`colors.service.ts:75`, `:98`); verificar qué usa realmente la UI y qué entrega WG                                                                   |
| Fotos                                           | `fotos` es una cantidad, no URL/BLOB                             | React exige foto para varios productos (`fetchProducts.ts:434`); conservar activos públicos existentes si se acuerda, o resolver con Federico. Integrar fotos WG nuevas estaba diferido: no ampliar alcance automáticamente |
| Facetas, Apto Alimentos, dificultad y taxonomía | No documentadas íntegramente                                     | `fetchProducts.ts:136`, `:475`, `utils/catalogFacets.ts`; definir lo indispensable para 15/19 y degradación visual aceptada                                                                                                 |
| Promoción y precios fiscales                    | MINORISTA, otras listas según llave                              | El backend calcula promo 15% (`wg-catalogo.mapper.ts:109`); confirmar coherencia con total de checkout, no asumir que se resuelve con metadatos                                                                             |

El híbrido local todavía requiere tablas/atributos/imágenes NG: es un hecho del **código actual**, no una
necesidad impuesta por WG. Dos opciones tras la consulta: adaptar respuesta WG al contrato React,
o mantener sólo metadatos propios ya autorizados. Si un dato imprescindible no existe en WG ni en
activos propios aprobados, elevar pedido escrito con campo, propósito y tabla mínima; no exportar aún.
No es aceptable aprobar catálogo sólo porque el endpoint da 200: React puede excluir filamentos sin
familia, peso/color o imagen (`fetchProducts.ts:383`, `:412`, `:434`, `:440`).

Listas a informar: lector minorista pide MINORISTA; mayorista añade MAYORISTA, con Clerk + permiso mayorista
(`stk-item.controller.ts:92`). El mapper también consume MINORISTA CON IVA si viene incluida.
La autorización nueva de lectura completa cubre **MINORISTA**: no extenderla por inferencia a otra lista.
Confirmar conjunto mínimo para la llave real y tratamiento de IVA antes de validar mayorista.

### Ejemplo de centavos para Federico

Caso aritmético, no pedido real: dos renglones distintos de $10,01 con cupón 50% producen $5,005 cada uno;
redondeados por renglón a $5,01 suman **$10,02**; descuento sobre el total da **$10,01**.
El formato visual sin centavos es una decisión funcional que se conserva. Pero React también usa
`Math.round` en **cálculos** (`utils/checkoutPricing.ts:8`, `:25`, `:31`; `cartPricing.ts:33`): el problema
no se limita a formatPrice. $10,60 se muestra como $11; no implica que se deba cobrar $11.
Proponer para aprobación: presupuesto backend exacto como única fuente del cobro conservando visualización,
con aclaración comercial acordada; o política explícita de precios finales enteros aceptada por WG/dueño.
No modificar presentación ni usar la tolerancia WG de $49 para esconder diferencias sistemáticas.

## 6. Las 15 pruebas de aceptación: cobertura y evidencia

Todas necesitan resultado registrado, origen **REAL_HTTP / MOCK_LOCAL / REVISION_CODIGO**, fecha/ciclo PRUEBA,
versión de backend/frontend, `test-...` para altas y respuesta sanitaria sin secretos ni datos personales.
Las 322 pruebas locales de esta revisión son mocks y HTTP local con dependencias simuladas, no esta aceptación.
El documento nuevo reconoce una primera conexión previa; su relato no reemplaza evidencia por caso.

| N.º | Caso                          | Situación actual / desarrollo mínimo                                                        | Evidencia real requerida                                                                                                                                           |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `/yo`                         | Herramienta preparada; identidad confirmada por Federico                                    | Nombre/origen/permisos esperados y CA válida; campos mínimos, nunca token                                                                                          |
| 2   | Nave                          | Intento y adaptadores parciales; conectar reserva antes de intención, vencimiento y tarjeta | UI reserva 15 min remotos; reserva primero, Nave sandbox después, WG factura/cobra DEBITO/CREDITO NAVE y total exacto                                              |
| 3   | Duplicado de pago             | Idempotencia interna/outbox; integración pendiente                                          | Misma operación/webhook simultáneo y repetido: un solo cobro remoto/local                                                                                          |
| 4   | Transferencia                 | Falta entrega de instrucciones condicionada y adjunto WG                                    | 20 min, archivo válido ≤1,5 MB, pagoAVerificar sin acreditación; posterior cobro local/reflejo UI                                                                  |
| 5   | Pago sin pedido               | Preconsulta de cobro actualmente lo impide                                                  | `/cobro` llega sin ALTA, 404 pagoGuardado visible al local; después pedido autorizado aplica sin duplicar                                                          |
| 6   | Cancelación/vencimiento       | DTO listos, no despacho; sincronización pendiente                                           | Liberación impago, NC pagado no entregado, carrito conservado al vencer, cobro local no cancelable automáticamente; NC ≠ devolución                                |
| 7   | Sin stock                     | Mocks validan quote/reserva; falta conexión                                                 | 422 noHay antes de pagar; ningún enlace/instrucción; sin reserva parcial                                                                                           |
| 8   | Envío/retiro                  | Mapper base existe; quote actual excluye envío/ajustes                                      | Costo/transporte correctos y sin doble envío; retiro sin exigir domicilio                                                                                          |
| 9   | MySQL readonly                | Barreras probadas, pero 503 y excepciones incompatibles                                     | Usuario real limitado en copia aislada; cero writes comerciales ERP, rutas 423, registro y avisos funcionando; log fallido no aborta pedido                        |
| 10  | WG ausente                    | Estado incierto interno, no checkout conectado                                              | Sin respuesta antes de reserva → no cobro; reconcilia misma identidad; cola recupera sin duplicar ni reiniciar reloj                                               |
| 11  | Flags apagados                | Regresiones NG aprobadas                                                                    | Ensayo aislado de NG sin llamadas WG ni cambios funcionales; no prueba en producción                                                                               |
| 12  | Histórico                     | Consulta interna GET y route pública bloqueada                                              | ID histórico autorizado de copia PRUEBA, 200 caminoViejo/factura vigente/saldo; sin cambiar camino ni escrituras                                                   |
| 13  | Rechazo cancelación histórica | Contrato/mocks, no operación real                                                           | POST autorizado sólo en PRUEBA de histórico de ensayo, 404 detalle.caminoViejo y sin escritura; aunque se espere rechazo sigue siendo POST y requiere autorización |
| 14  | pagoNoCubre                   | Clasificación/revisión parcial                                                              | Faltante >$49: 422 pagoNoCubre+pagoGuardado; dinero visible al local, no reintento automático ni pedido marcado pagado                                             |
| 15  | 503 ocupado                   | Clasificador/backoff preparados                                                             | Inyección/control coordinado con WG PRUEBA; mismo cuerpo/operación tras Retry-After, sin efecto duplicado                                                          |

No habilitar producción para conseguir evidencia. Evitar la recopia de 07:30; detener el lote si ocurre
renovación o identidad inconsistente. El estado local puede sobrevivir a un borrado remoto de PRUEBA:
no interpretar el 404 del día siguiente como permiso para cobrar/recrear. Separar lotes con fecha/UUID y
resolver manualmente cualquier incertidumbre antes de empezar otro.

## 7. Dependencias, trabajo mínimo y fechas

Horarios de Mendoza/Buenos Aires (UTC−03:00). Las fechas son **objetivos**, no resultados prometidos.
No ampliar mejoras M10–M25, fotos nuevas, QR ni completar D2 por inercia.

| Orden | Cambio o evidencia                                                              | Depende de                                                           | Criterio de salida / prioridad                                                                                                    |
| ----- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 0A    | Corrección CUIT mínima + pruebas negativas, sin tocar NG financiero             | Aprobación de implementación independiente                           | No domicilio/pin/observaciones públicos; conservar captura manual. Urgente 12–13/12                                               |
| 0B    | Eliminar secreto general del navegador; autorización acotada y plan de rotación | Inventario React/panel y fuente confiable de identidad               | Navegador no puede listar/modificar ERP; secretos sólo servidor. Bloquea publicación segura                                       |
| 0C    | Confirmar versión 3f4d044 publicada y eliminación TEST C                        | Operador autorizado; sin despliegue en esta tarea                    | Evidencia de hash/401/403 y confirmación humana. No sustituye 0A/0B                                                               |
| 1     | `/yo` y catálogo MINORISTA completo, inventario de campos de metadatos          | CA/token privados, autorización GET ya otorgada                      | Registro completo paginado, cuota controlada, no extracción NG. Puede hacerse en paralelo con 0                                   |
| 2     | Validar persistencia intento en MySQL 8.0.46 aislado                            | Autorización separada para fixtures/migración de ensayo              | UNIQUE/concurrencia/reinicio/rollback/precisión reales; usar guía de etapa 1, no bases productivas                                |
| 3     | Cotización comercial final e identidad inmutable de solicitud                   | Datos WG, moneda/IVA/descuentos/envío cerrados                       | Mismo total por línea y final en WG/pago; scope autenticado y clave estable; resolver Number del mapper existente                 |
| 4     | Puente intento → reserva POST WG antes de pagar                                 | 2, 3; contratos actuales; escritura PRUEBA autorizada posteriormente | Persistir operación/cuerpo estable antes de enviar; respuesta reservado+vigente. Timeout → consulta/reconciliación sin cobrar     |
| 5     | Composición y flags de instancia checkout aislada                               | 4; diseño de acceso seguro                                           | Reemplazar sólo entonces el rechazo de arranque y bloqueo de compras por lecturas; producción NG intacta, sin fallback por pedido |
| 6     | Checkout UI aislado y adaptadores de Nave/transferencia                         | 0A/0B, 4, 5; sandbox Nave y política de enlace tardío                | Guardar key/replay; no link/instrucciones antes de reserva; carrito conservado; reservaVence remota. Objetivo mínimo 15/12        |
| 7     | Cobros e idempotencia remota, incluyendo históricos/tardíos                     | 4, evidencia Nave fiable                                             | Permitir `/cobro` sin exigir pedido remoto operable; pagoGuardado visible al local; sin convertir NG a WG ni re-ALTA histórico    |
| 8     | Comprobante, consulta mínima estado/vigente/saldo/cobro local y cancelación     | 6, 7; contratos D2.1                                                 | Cubrir 4/6/12/13; no borrar ni inferir devolución; no cron de vencimiento WG                                                      |
| 9     | Excepciones de base, 423, cron NG apagados tras corte y mantenimiento UI        | 0B; acuerdo log/dm_espera                                            | Prueba 9 y cartel backend+frontend efectivos; back legítimo disponible                                                            |
| 10    | Hoja operativa con flags reales y reapertura acordada                           | 5, 9 y respuesta de Federico sobre fecha                             | Entregar versión provisional el 15/12; final sólo tras gates y ensayos, no comandos actuales que derriban app                     |
| 11    | Cerrar las 15 evidencias y ensayo general                                       | 0–10 y permisos de prueba separados                                  | 19/12/2026 15:00, sin bloqueantes; ante fallo mantener mantenimiento/no cobrar                                                    |

**Para el 15/12:** objetivo demostrable de reserva PRUEBA antes del pago, casos 1/2/7/10/11 y hoja de flags.
No se cumple mostrando sólo un mock o una fila COTIZADO. Si no se llega, informar exactamente qué falta;
el 19/12 no reemplaza trabajo pendiente con activación en producción. El freeze pedido desde el 16/12
requiere acordar con Federico las correcciones surgidas del ensayo del 19, sin atribuir autorización implícita.

### Decisiones de diseño mínimas que cambian el plan previo

- Reutilizar intento persistente, contratos/mappers y ALTA/COBRO existentes donde sean compatibles;
  no duplicar otra cola. Diseñar antes la atomicidad intento/operación para no enviar un ALTA huérfano.
- La reserva debe confirmarse en la interacción del checkout. Los reintentos durables pueden continuar
  reconciliando después, pero jamás habilitar pago sólo por “encolado”. No mantener transacción MySQL
  abierta durante HTTP ni reiniciar reserva con un externalId nuevo tras timeout.
- Separar **prohibición de mutación comercial histórica** de **aviso financiero obligatorio**.
  Retirar el veto previo de histórico/ausente únicamente de la ruta de cobro diseñada; no relajar ALTA,
  liberar/cancelar/comprobante. Mantener trazabilidad NG y envío de pago exacto/idempotente a WG.
- No equiparar saldo cero con que nuestro cobro se aplicó, ni NC con devolución. Sin correspondencia
  de operación, revisión visible al local y seguimiento persistente, sin nuevo cobro.
- Para `dm_espera`, acordar deduplicación con INSERT-only o cambio explícito del permiso/modelo.
  Hoy `save(existente)` requiere UPDATE. No conceder UPDATE general ni debilitar la barrera SQL para resolverlo.
  La excepción de log debe ser acotada y su fallo no abortar venta; conservar diagnóstico seguro en back.
- El aviso también consulta disponibilidad NG (`espera.service.ts:88`), no disponibleWeb WG.
  Alinear su lectura con la fuente vigente y comprobar duplicados, sin exportación NG ni cambios de stock.
- Mantener cron NG detenidos con bloqueo ERP. No retomar liberaciones históricas cuando WG gestione
  comprometido; no recalcular stock viejo ni generar una “marca de corte” adicional como trabajo obligatorio.

### Flags: hoja provisional, no instrucciones de activación

| Fase                      | Valores/condición a diseñar y probar                                                                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NG actual                 | WG_API_ACTIVA=false, WG_LECTURAS_ACTIVAS=false, WG_DESPACHO_ACTIVO=false, WG_PAUSA=false; mantenimiento/ERP readonly según operación actual, sin cambiarla aquí                                       |
| Catálogo de prueba actual | APP_ENV=test, ERP_SOLO_LECTURA=true, WG_LECTURAS_ACTIVAS=true, WG_API_ACTIVA=false, WG_DESPACHO_ACTIVO=false; compras bloqueadas intencionalmente                                                     |
| Ensayo checkout futuro    | Sólo tras cambios 4–5: APP_ENV=test, ERP readonly, claves PRUEBA, camino WG y despacho probados. La combinación aún no es admitida por el código; no copiar a producción                              |
| Corte desde 31/12 14:15   | TIENDA_MANTENIMIENTO=true y ERP_SOLO_LECTURA=true; no compras nuevas ni cola de altas de esas horas; lecturas disponibles; preservar webhooks/pagos entrantes de forma durable                        |
| Reapertura futura         | Fecha por confirmar; clave real validada, ruta WG integrada, WG_API_ACTIVA=true, WG_DESPACHO_ACTIVO=true, WG_PAUSA=false, lecturas probadas; quitar mantenimiento sólo tras pedido autorizado exitoso |

El worker hoy no despacha durante mantenimiento (`erp-outbox.worker.ts:25`). Debe acordarse cómo
entregar pagos entrantes al Buzón durante el corte o recuperar inmediatamente después, sin abrir checkout.
No usar WG_PAUSA como “seguir aceptando pedidos durante el cartel”. El back debe conservar pagos ya hechos.
Además, el worker comprueba WG_DESPACHO_ACTIVO/WG_PAUSA/mantenimiento, **no WG_API_ACTIVA**:
apagar sólo WG_API_ACTIVA no es un interruptor universal de llamadas HTTP. El procedimiento debe tratar
despacho y lecturas por separado y comprobar sus combinaciones; hoy no se modifica ninguna.

## 8. Contradicción de reapertura: bloqueante operativo

En §2 del Word 12/12: mantenimiento «hasta el **2/1 a las 09:35**».
En el mismo párrafo pide presencia «el **1/1 a las 09:35**»; en “Fechas” dice «**1/1 a las 09:35**:
la tienda vuelve a cobrar por WG». Los documentos del 09/12 también dicen 1/1.

Está confirmado el inicio: **31/12/2026 14:15** tras cierre local 14:00.
No está confirmada una única hora/fecha de reapertura. Pedir respuesta escrita **01/01/2027 o 02/01/2027,
09:35 UTC−03** y distinguir prueba controlada de apertura al público. No programar reapertura automática.
Si no hay confirmación y gates superados, el criterio seguro documentado por Federico es mantener
cartel y no cobrar; el local puede abrir WG independientemente. La disponibilidad de Gabriel sólo la confirma Gabriel.

## 9. Preguntas pendientes para Federico/Gabriel

### B1–B11: bloqueadas por falta del enunciado

| Identificador original | Estado de respuesta                                  |
| ---------------------- | ---------------------------------------------------- |
| B1                     | Pendiente de Word Temas 09/12; no inventar enunciado |
| B2                     | Pendiente de la misma fuente                         |
| B3                     | Pendiente de la misma fuente                         |
| B4                     | Pendiente de la misma fuente                         |
| B5                     | Pendiente de la misma fuente                         |
| B6                     | Pendiente de la misma fuente                         |
| B7                     | Pendiente de la misma fuente                         |
| B8                     | Pendiente de la misma fuente                         |
| B9                     | Pendiente de la misma fuente                         |
| B10                    | Pendiente de la misma fuente                         |
| B11                    | Pendiente de la misma fuente                         |

Esto **no da por contestadas B1–B11**. Solicitar archivo o texto exacto y completar trazabilidad
contra código sin renumerar P1–P19. Pedir además las secciones omitidas 8–10 o su objeto esperado;
no afirmar que un informe de otra estructura cumple esa deuda.

### Preguntas concretas adicionales (no son una reconstrucción de B)

1. **Reapertura/presencia:** ¿prueba controlada y apertura pública el 1/1 o 2/1 a las 09:35?
   Gabriel debe confirmar disponibilidad 31/12 14:15 y ambas fechas candidatas.
2. **Metadatos WG:** ¿items real proporciona peso neto, marca/material/línea/origen, atributos,
   nombres/HEX múltiples, orden y taxonomías? ¿En qué campos/rutas documentadas? ¿Qué imágenes/activos
   existentes conservamos, considerando fotos WG nuevas fuera de alcance?
3. **Listas/moneda:** la tienda tiene minorista y mayorista; ¿la llave real incluirá MINORISTA,
   MINORISTA CON IVA y MAYORISTA, o una selección? ¿Permiso de prueba mayorista? Confirmar código moneda,
   IVA y regla final por renglón, sin reabrir la decisión visual sin centavos.
4. **Dinero anunciado/cobrado:** validar el ejemplo anterior y política para cálculo exacto conservando
   formatPrice. ¿Qué aclaración o política comercial permite evitar discrepancias al pagar?
5. **Nave (Gabriel/proveedor):** vigencia/unidad de duration_time, cobro después de 15 minutos,
   consulta/cancelación e idempotencia de intención, firma y reintentos de webhook. No está demostrado
   que el enlace viejo deje de cobrar; debe resolverse antes de permitir otro intento que pueda duplicar compra.
6. **Cobros durante mantenimiento:** ¿cuándo WG PRUEBA/real admite `/cobro` durante el corte y quién
   revisa Buzón? Acordar entrega/reintento sin abrir compras y evidencia de atención humana.
7. **Permisos excepcionales:** confirmar deduplicación INSERT-only para avisos o permiso específico/modelo
   alternativo; registro no bloqueante. No otorgar UPDATE de ERP por conveniencia.
8. **Seguridad operativa:** confirmar versión publicada de 3f4d044, custodia/rotación del secreto general,
   visibilidad de repos, revisión de accesos y eliminación TEST C de PC/pendrive. No solicitar secretos por chat.
9. **Transferencias:** confirmar política final de reserva pausada por comprobante y cambios cancelado
   desde el local; las extensiones no deben calcularse con un reloj propio de tienda.
10. **Sync mínima:** confirmar ejemplos de X→B vigente/reemplazos/saldo/NC, y qué evidencia distingue
    nuestra operación del cobro hecho en local. Los DTO D2.1 no prueban la semántica real por sí solos.
11. **Prueba de escritura:** coordinar autorización/casos `test-...`, cancelación histórica controlada,
    simulación 503 ocupado y ciclo de recopia; autorización GET no es autorización general para POST.
12. **Calendario:** acordar alcance mínimo al 15 y correcciones permitidas después del freeze,
    responsables de observación el 19/12 15:00 y criterios explícitos de no apertura.

Respuestas de código ya disponibles para devolver al local: writes de colores/atributos existen en
`ColorsService` y taxonomía (incluidos múltiples HEX); hay modificación `vta_cliente` fuera del pedido por
CRUD/sync; hay registro propio separado en back; cron NG se detienen al bloquear ERP; reintentos outbox
persisten pero REVISION no implica que el Buzón WG haya recibido nada; seguimiento X→B no está conectado.
Completar con las preguntas exactas B y evidencia real, no volver a consultar hechos ya confirmados
(llave PRUEBA, máximo 500, autorización GET MINORISTA, reserva previa y vencimiento automático).

## 10. Evidencia ejecutada en esta revisión y bloqueantes finales

Ejecutadas **322 pruebas aprobadas en 12 suites**, 0 fallos y 0 omitidas dentro de esta selección:
consulta CUIT, histórico HTTP, ApiTokenGuard, NG release, corte, barreras HTTP, configuración,
catálogo WG, contratos D2.1, intento checkout, outbox corte y REVISION.
Resultado local: `.tmp/wg-plan-20261212-tests.json`. No se repitió la suite completa de 969;
sus 43 integraciones nativas pendientes siguen pendientes. No confundir estos números con ensayos WG.
No se ejecutó la herramienta MySQL del intento ni los 15 casos reales de aceptación.

**Bloqueantes reales para ensayo completo del 19/12:**

- Seguridad CUIT/token general sin corregir y despliegue de 3f4d044 sin evidencia operativa.
- Checkout aún NG, flags WG incompatibles con arrancar/comprar, sin reserva remota integrada previa al pago.
- Presupuesto final/centavos, identidad inmutable y vigencia de Nave sin cerrar/verificar.
- Cobros de históricos/ausentes bloqueados por diseño actual; REVISION local insuficiente para el local.
- Transferencia/comprobante, cancelación/liberación y sincronización mínima no conectados.
- Excepciones ERP/log/avisos y HTTP 423 no compatibles con el código/permisos propuestos.
- Evidencia real de catálogo completo/metadatos y concurrencia/persistencia nativa del intento pendiente.

**Bloqueantes de la hoja final de corte:** fecha de reapertura contradictoria, responsables/presencia,
credencial real/listas y evidencia de versión/flags/permisos publicados; B1–B11 y deuda documental sin fuente.
Estos no impiden avanzar en correcciones locales y mocks, pero sí cerrar la aceptación operativa.

**Próximos cambios locales propuestos, aún no autorizados para implementar por esta solicitud:**
CUIT mínimo con tests negativos; retiro de secreto general de React con rutas/autorización acotadas;
cotización exacta final; puente de reserva persistente del intento; excepción financiera para `/cobro`
histórico; compatibilidad readonly/avisos/423 y cartel. Cada cambio pequeño con diff y pruebas antes
de solicitar publicación. Mantener NG activo en producción y el histórico bloqueado mientras se revisan.
