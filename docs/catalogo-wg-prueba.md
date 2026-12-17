> V2 (14/12): el lector WG ya no depende de metadatos NG. Procedimiento y contrato
> vigentes: [catalogo-wg-v2.md](catalogo-wg-v2.md). Las instrucciones de exportacion
> o ensamblado hibrido anteriores son historicas; no autorizan extraer NG.

# Catalogo WG de prueba y siguiente checkout minimo

Preparado el 11/12/2026. Cambios locales sin commit, despliegue ni migraciones.
No se modifico Web-WeTECH, backend_prod, configuracion real o credenciales.

## Evidencia y limite del contrato

Gabriel informo lecturas reales desde 192.168.10.100 con Node 20 y CA local:
`/api/servicio/yo` 200 (tienda-prueba, catalogo/pedidos, tienda, principal), e
`items?lista=MINORISTA&pagina=1&porPagina=5` 200, total 1445 y precio textual.
Son resultados aportados por el operador; este desarrollo NO volvio a consultar
WG. No se dispone aqui del cuerpo completo real para validar todos sus campos.

La fuente de los mocks es la seccion 3.2 de
`20261209 - Gabriel - Prompt para su IA.md`: items paginados, precios por lista
y moneda, flags de publicacion y `disponibleWeb`. No se aplicaron los parches
originales automaticamente ni se importo su fallback de stock a MySQL.

## Lectura actual NG y consumidores React

- React usa `GET /stk-item/catalogo`, y para mayoristas aprobados,
  `GET /stk-item/catalogo/mayorista` con sesion Clerk y MayoristaGuard.
  El segundo mantiene `{ minimumPurchaseKg, products }`; el primero un arreglo.
- `Web-WeTECH/src/services/fetchProducts.ts` adapta productos y variantes,
  interpreta precios como Number, consulta `/colors` y, para complementos sin
  `idPadre`, hace una consulta adicional `/stk-item/:id`.
- React tambien obtiene facetas de `/stk-item/atributos/facetas`. Agrupa colores,
  pesos y opciones y utiliza las listas mayoristas para filamentos aprobados.
- El catalogo NG se arma en `StkItemService.getCatalogo`: consulta items,
  precios/monedas, existencias, familia y atributos propios/heredados en bloque.
  Agrupa por padre/identidad. La disponibilidad NG suma cantidad por deposito,
  sin volver a descontar comprometido. La cotizacion DOL y los redondeos NG
  permanecen intactos.
- Antes de este cambio, `WG_LECTURAS_ACTIVAS` no seleccionaba las lecturas.
  `WgApiClient` ya tenia transporte TLS/token/timeout y lectura individual;
  `WgErpAdapter` mapea el item para checkout, no el catalogo React agrupado.

## Arquitectura implementada

`StkItemController -> WgCatalogoService` selecciona la lectura unicamente para
los dos endpoints de catalogo. El resto de NgErpOperations y StkItemService no
cambia. Con el flag apagado se delega directamente al mismo catalogo NG,
con los filtros y permiso mayorista originales; no se exigen URL/token/CA WG.

Con lecturas activas, se obtiene una instantanea completa de MINORISTA mediante
`WgApiClient.leerItems`, solo GET. Si el solicitante supera los controles
mayoristas existentes se obtiene tambien MAYORISTA, paginada, sin exponer sus
precios a solicitudes minoristas. No se hace una llamada WG por SKU.

El mapper asocia por ID/SKU exacto con los metadatos del catalogo NG. Conserva
colores, pesos, atributos, imagenes, opciones y claves de agrupacion. Sustituye
TODOS los campos comerciales de precio, precio desde, promocion y stock;
ninguno queda como respaldo NG. `idPadre` proviene de WG y evita la consulta
adicional que React hacia para esos complementos.

### Fuentes que siguen siendo MySQL

| Informacion | Fuente en este alcance |
| --- | --- |
| Conjunto de familias/variantes, agrupacion, opciones, colores y pesos | `stk_item`, `stk_atributo_nodo`, `stk_atributo`, `stk_familia` via catalogo NG |
| Fotos y observaciones | Metadatos locales; no se interpreta `fotos` (cantidad) como una URL WG |
| Facetas, colores/hex y puentes de color | Endpoints existentes y sus consultas ERP/back |
| Precios y cotizaciones NG | Se siguen LEYENDO por reutilizar el armado existente, pero sus valores comerciales se descartan en la salida WG |
| Existencias NG | Misma consulta heredada; NO se usan para disponibilidad en salida WG |
| Clientes, envios, detalle individual fuera del catalogo y operaciones NG | Sin cambios; no se convierten implicitamente en llamadas WG |
| Usuarios y autorizacion mayorista | Back/Clerk existentes |

Esto es un catalogo hibrido, no un reemplazo completo de MySQL. Un SKU WG que
no tiene metadatos locales no aparece automaticamente; no se inventan colores,
pesos o imagenes a partir de descripciones. Un SKU local ausente de la lectura
completa WG queda no visible, sin precio y con stock cero. Se debe comparar la
cobertura real antes del ensayo: el total 1445 WG no implica 1445 productos React.

### Importes, monedas y estados comerciales

- Se exige precio textual decimal no negativo, hasta cuatro decimales. Se
  conserva el texto original y se usa BigInt para comparar minimos y aplicar el
  15% base ya existente en las categorias correspondientes. La promocion se
  redondea a centavos, mitad hacia arriba; no se convierte dinero a Number.
- Se conserva precio/moneda confirmado en `preciosWg`; el API mantiene los campos
  compatibles `precioVtaCotizadoMin`, `invoicePrice` y `wholesalePrice`.
- No se inventa la respuesta de `/dolar` ni se usa cotizacion NG. Una moneda
  distinta de `WG_CATALOGO_MONEDA` no se presenta como pesos: no se publica el
  precio comercial. MAYORISTA ausente/no local queda null; React conserva su
  comportamiento de usar MINORISTA en ese caso, nunca MAYORISTA NG.
- `invoicePrice` usa MINORISTA CON IVA si vino en la respuesta y es moneda local;
  de lo contrario mantiene la compatibilidad de usar MINORISTA. No se agrega IVA
  ni se infiere condicion fiscal. Su validez para facturar necesita confirmacion
  contractual y NO se usa para iniciar un checkout WG en esta fase.
- Solo `disponibleWeb` determina stock; no se resta comprometido/colchon otra vez.
  Un articulo sin stock conserva stock cero. Padres, discontinuados, no visibles,
  ausentes o sin precio local no se ofrecen comercialmente.
- Campos comerciales obligatorios ausentes/invalidos invalidan la lectura entera.
  No se convierten null, vacio, booleanos o NaN en stock cero valido. Se exige
  boolean real para visible/esPadre/discontinuado y padre string/null. Si WG real
  usa otro tipo, se detiene la prueba hasta confirmar/adaptar el contrato.

El formato React SIN centavos es una decision funcional existente confirmada
por Gabriel. Se conserva formatPrice y no se considera defecto ni requisito de
cambio para aprobar el catalogo. React tambien usa Number y redondeos en sus
calculadoras heredadas: eso es distinto del formato visual. Antes de autorizar
pagos hay que acordar el importe comercial y asegurar coherencia con WG/NAVE;
conservar texto exacto en el API no certifica ese flujo. Aqui las compras siguen
bloqueadas. Ver el analisis monetario separado en validacion-real-catalogo-wg.md.

## Paginacion, frescura y fallos

- Paginas de 200, maximo 50 (10000 items). Verifica total/pagina/porPagina,
  duplicados, paginas incompletas y cambio de total durante el recorrido. El
  conjunto solo se publica al completar todas las paginas. No es una instantanea
  transaccional WG: un total estable no prueba ausencia de cambios entre paginas.
- Cache solo en memoria, por lista y por proceso, 30 segundos desde el comienzo
  de la lectura. Solicitudes concurrentes comparten el mismo recorrido. No hay
  cron, worker, precarga al arrancar ni escritura de cache en base.
- No se usa `desde`: solo marca ficha/precio y omite cambios de stock. Tras vencer
  cache, el siguiente GET vuelve a leer TODAS las paginas. Un reinicio pierde
  la cache y la primera solicitud vuelve a cargar.
- Si la lectura completa tarda mas de 30 segundos, o la instantanea vence al
  armar los metadatos, no se entrega como fresca.
- 401, 403, 429, 5xx, timeout, TLS o contrato invalido producen 503 sanitizado
  `ERR_CATALOGO_WG_NO_DISPONIBLE`; no se exponen cuerpos internos ni secretos y
  no se cae a precios/stock NG. Una falla WG descarta la cache comercial.
- 401/403 y fallas de configuracion TLS/CA/credencial detienen nuevas solicitudes
  WG hasta reiniciar la instancia luego de corregir la causa (retryable:false).
  No insistir con tokens incorrectos: WG limita 20 intentos en 15 minutos.
- El 429 usa Retry-After si existe; sin cabecera espera 60 segundos. Otras fallas
  de transporte/contrato esperan 5 segundos. `retryAfterSeconds` permite al
  cliente esperar; no hay reintentos automaticos ni espera bloqueante de HTTP.
- Para los 1445 items informados son ocho GET por lista/refresco: 16/minuto para
  MINORISTA consultada continuamente, 32 incluyendo MAYORISTA, por proceso. El
  limite WG informado es 600 GET/minuto compartidos por token; considerar otras
  instancias/consumidores. No aumentar replicas sin calcular ese presupuesto.
- React actualiza en sus cargas/recargas actuales; no se agrego polling frontend.
  Una pantalla abierta conserva su estado hasta recargar. El TTL backend no
  actualiza el navegador por si solo. El proxy de PRUEBA no debe cachear estas
  respuestas. El checkout futuro siempre tendra que reservar/revalidar en WG.
  `updatedAt` sigue describiendo la ficha local; no es la hora de observacion de
  stock WG ni se utiliza para decidir la frescura de la cache.

## Configuracion de una instancia NUEVA y aislada

No editar backend_prod ni sus variables. Usar frontend de prueba apuntando
exclusivamente al backend de prueba; DB ERP/back de prueba verificadas por el
operador. APP_ENV=test es una barrera de codigo, no una prueba de aislamiento
de red o de la base a la que esta ligado el token.

```dotenv
APP_ENV=test
WG_LECTURAS_ACTIVAS=true
ERP_SOLO_LECTURA=true
WG_API_ACTIVA=false
WG_DESPACHO_ACTIVO=false
WG_API_URL=https://192.168.10.50:8443
WG_CA_CERT=/ruta/privada/montada/ca-local.crt
WG_API_TIMEOUT_MS=5000
WG_CATALOGO_MONEDA=CODIGO_CONFIRMADO_POR_WG
```

El ultimo valor es un marcador que debe sustituirse por el codigo REAL de
`precios.MINORISTA.moneda` (por ejemplo PES solo si WG lo confirma). No se
supone que "principal" signifique una moneda. Inyectar WG_API_TOKEN desde el
almacen privado habitual; no se incluye token en este archivo ni certificados
en Git. Montar CA solo lectura; conservar validacion TLS y sin redirecciones.

El arranque exige APP_ENV=test, ERP_SOLO_LECTURA=true y despacho apagado. Con
WG_API_ACTIVA=true sigue rechazando el arranque. La precondicion existente de
compras rechaza crear pedido/iniciar NAVE cuando WG_LECTURAS_ACTIVAS esta activo,
con 503 `ERR_CATALOGO_WG_SOLO_LECTURA`. No se modifica el flujo interno NG ni
el tratamiento de cobros/webhooks. Los cron NG permanecen sin cambios y su
proteccion ya existente reconoce ERP_SOLO_LECTURA.

Con el flag false el catalogo conserva el camino NG. Volver a false no es una
recomendacion para hacer pruebas de compras: mantener las otras barreras de la
instancia de prueba hasta una autorizacion expresa.

## Pruebas y comprobaciones reales pendientes

Las pruebas usan objetos simulados del contrato, transporte HTTP en loopback,
TLS/timeout simulados y repositorios simulados. No se uso ninguna base ni API
WG real, no se ejecuto SQL y no se modificaron flags de procesos desplegados.
La suite completa incluye regresiones catalogo NG, checkout/pagos existentes y
bloqueo de historicos. Resultado final del 11/12/2026:

- `pnpm exec jest --runInBand`: **912 aprobadas, 43 omitidas; 67 suites aprobadas**.
  Son 76 pruebas adicionales respecto de las 836 del arbol local anterior.
- Las 43 omitidas son 27 integraciones outbox y 16 de proyeccion D2 con bases
  descartables cuyos ejecutables no estan configurados. No se habilitaron ni se
  ejecutaron migraciones para esta tarea.
- `pnpm exec tsc --noEmit --incremental false` y `git diff --check`: correctos.
- No se ejecuto test:e2e que levanta AppModule con conexiones reales, ni pruebas
  visuales/automatizadas de React; Web-WeTECH no tiene cambios en esta entrega.
- Los archivos D2 que ya estaban pendientes antes de este trabajo siguen
  separados: no se modificaron sus contratos, proyeccion, SQL ni outbox.

Antes de considerar validado el catalogo: capturar respuesta real saneada con
tipos, codigos de moneda y listas; probar todas las paginas y MAYORISTA; comparar
SKUs/atributos locales, totales, stock con colchon y productos en moneda extranjera;
revisar comportamiento visual de colores/pesos/imagenes y limites de precio del
frontend. Autorizacion y ejecucion de esas lecturas se coordinan por separado.

## Checkout WG siguiente: diseno, NO implementado

1. Confirmar cliente con WG por CUIT/DNI->CUIT. Usar el contrato real de cliente
   existente/nuevo y condicion IVA, sin escribir clientes ERP directamente.
2. Crear identidad local `origen+externalId` estable y persistir la intencion y
   el payload exacto ANTES de enviar. Ante recarga/doble click/timeout recuperar
   ese intento; no generar otro UUID indiscriminadamente.
3. Enviar POST pedidos con reservar:true. Confirmar identidad, estado reservado
   y plazo/vencimiento remoto validado ANTES de iniciar NAVE o mostrar datos
   bancarios. 422 sin stock no inicia pago. Un resultado ambiguo se consulta o
   repite idempotentemente con el mismo payload; no se trata como alta nueva.
4. Solo con reserva confirmada, generar NAVE o mostrar transferencia: 15/20
   minutos segun WG. Confirmar unidad y vigencia de duration_time de NAVE, usar
   vencimiento WG sin reiniciarlo al recargar/reintentar y rechazar nuevos pagos
   si no se puede confirmar la reserva. El carrito sigue sin reservar.
5. Verificar el pago con NAVE y persistir una operacion de cobro unica/reintentable
   antes del ACK. Enviar /cobro y conciliar respuesta/consulta remota; distinguir
   pagoGuardado, pagoNoCubre, ocupado/Retry-After y ambiguos sin duplicar cobros.
   Conservar importes textuales/unidades enteras exactas, no totales recalculados
   con Number del navegador. No confundir saldo cero con nuestro cobro.
6. Transferencia: archivo validado y vinculado al pedido, pagoAVerificar y reloj
   suspendido segun WG; despues consultar cobro local/factura vigente. No confundir
   comprobante subido con pago acreditado, ni NC con dinero devuelto.

Reutilizar contratos/outbox existentes tras alinear sus diferencias conocidas:
los cobros historicos/sin pedido no deben ser bloqueados por el preflight actual;
404 pagoGuardado no crea otro pedido; 422 pagoNoCubre y tolerancia de $49 necesitan
tratamiento explicito. Mantener erp_camino=NG para historicos, no reenviar altas
antiguas ni habilitar acciones comerciales sobre caminoViejo:true. El endpoint
historico permanece bloqueado por el parche de seguridad independiente.

No habilitar compras quitando solo la barrera de lectura. El siguiente cambio
requiere autorizacion, pruebas NAVE/WG PRUEBA y completar las respuestas reales
de reserva/vencimiento. No hay cambios de outbox, migraciones o checkout aqui.
