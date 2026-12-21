# Integracion WG: actualizacion contractual del 21/12/2026

Fecha de revision: 21/12/2026. Dictamen: **NO-GO para una compra completa**.
Esta entrega no activa adaptadores, rutas publicas, flags, migraciones, pagos ni
conexiones externas. El checkout NG y su webhook no se modifican.

## Fuentes y limites

Se leyeron los cuatro documentos disponibles exigidos por la solicitud:

- `docs/habilitacion-primer-ensayo-wg-nave-sandbox.md`;
- `docs/checkout-wg-v4-v5-nave-sandbox.md`;
- `docs/cobro-wg-prueba-conciliacion-simulada.md`;
- `docs/v5-revalidacion-mysql-resultados.md`.

No se encontraron `20261221 - Gabriel - Respuestas de WG sobre el cobro.md` ni
`20261221 - Gabriel - Tienda con WG lista antes del 31 y preguntas.docx` en el
repositorio o los adjuntos accesibles. Se implementaron solamente las
confirmaciones reproducidas literalmente en la solicitud adjunta. No se
incorporaron esquemas o rutas de factura que dependan del contenido ausente.

## Componentes existentes y cambios

V3 ya cotiza y revalida con importes exactos. V4 conserva intento, reserva,
pedido local e idempotencia. V5 conserva evidencia verificada, correlacion,
outbox, recuperacion y un unico cobro. Nave y cobro WG reales siguen cerrados.

Cambios de esta entrega:

1. Se confirmo que la identidad financiera Nave actual es SHA-256 hexadecimal
   estable de 64 caracteres; cumple el contrato WG de 1 a 64 caracteres.
2. La operacion que entra a V5 ahora se valida directamente con maximo 64
   caracteres y es la unica clave idempotente local/remota del cobro. Medio,
   referencia e importe son contenido y una diferencia queda en conflicto.
3. `PedidoD2Wg` interpreta `cobros[]` de forma estricta: numero, operacion,
   importe y medio. El pedido se atribuye por la identidad del GET padre.
4. Una operacion queda aplicada solamente si hay un unico cobro con operacion,
   numero, importe y medio coincidentes. Saldo cero, factura y `cobro.numero`
   singular no bastan. Una factura nunca aprueba automaticamente el pedido.
5. Un HTTP 200 sin esa atribucion queda en `V5_VERIFICAR`; ya no completa la
   outbox. `operacionYaAplicada` con contenido diferente pasa a revision.
6. `409 bloqueo:true`, 423, 429 y 503 reintentables conservan exactamente cuerpo
   y operacion. `Retry-After` se propaga hasta `proximo_intento`; 429 conserva el
   minimo de 60 segundos. Timeout y respuestas ambiguas cambian a consulta.
7. El lease ya no es un valor fijo de 30 segundos. El puerto declara la cota
   total de `/yo + preconsulta + POST/GET`; V5 agrega un margen de 15 segundos.
   El adaptador de prueba declara 180 segundos, que cubren las tres llamadas con
   el maximo configurable actual de 60 segundos cada una. Una cota ausente o
   fuera de rango bloquea el despacho antes de reclamar la operacion.

No se agrego un estado que apruebe `pedido`, no se modifico stock y no se
recalcularon pedidos existentes.

Archivos funcionales modificados:

- `src/erp/wg/wg-d2-contracts.ts`, `wg-d2.mapper.ts` y `wg-api-error.ts`;
- `src/erp/checkout-wg/cobro-financiero-wg.port.ts` y su adaptador de prueba;
- `src/erp/checkout-wg/conciliacion-cobro-wg.ts`;
- `src/erp/checkout-wg/checkout-wg-financiero.service.ts`;
- sus pruebas focalizadas de mapper, HTTP, conciliacion y V5.

## Frontend y Nave

La inspeccion de `Web-WeTECH` confirma:

- V3 existe en `/validacion-wg/presupuesto`, solo en DEV;
- no hay cliente V4 para `/checkout-wg/v1/intentos`;
- `Checkout.tsx` continua usando `/pedido` NG;
- `PaymentCallback.tsx` consulta pedidos NG;
- no existe una ruta WG autenticada que entregue un enlace Nave validado.

No se modifico el frontend. Faltan de Nave los contratos oficiales de alta,
recuperacion idempotente tras timeout, consulta autoritativa, comercio/POS,
moneda/importe capturado, autenticidad de avisos, reintentos y vigencia del
enlace. Hasta recibirlos no debe publicarse un receptor ni reinterpretarse el
retorno del navegador como pago.

## Validacion local

- Focalizada de contrato y V5: 5 suites, 267 pruebas aprobadas.
- Regresion V3/V4/V5, outbox y pedido NG: 19 suites aprobadas, 538 pruebas
  aprobadas y 27 integraciones omitidas por sus guards existentes.
- Suite actual de `Web-WeTECH`, sin modificar el frontend: 261 pruebas aprobadas.
- ESLint de todos los TypeScript modificados: aprobado.
- `nest build`, TypeScript sin emision y `git diff --check`: aprobados.

Todas las pruebas fueron locales con mocks. No se conectaron WG, Nave, MySQL,
Docker ni produccion.

## Facturacion WG pendiente

La solicitud nombra consulta de pedido, `/factura`, `/facturas` y
`/comprobantes/vigente`, pero los documentos ausentes contienen el contrato que
debe fijar ruta completa y esquemas. Antes de implementar se necesita confirmar:

- ubicacion exacta y parametros de cada ruta;
- identificadores estables de documento y del cobro relacionado;
- factura vigente frente a reemplazada/anulada;
- notas de credito, recibos, CAE pendiente y paginacion;
- vinculo entre cobro, recibo, factura y pedido.

La conciliacion actual conserva esos casos para revision y no infiere pago,
reintegro ni aprobacion.

## Configuracion futura de la instancia de ensayo

Sin valores secretos: `APP_ENV=test`, `ERP_SOLO_LECTURA=true`,
`WG_API_ACTIVA=false`, `WG_DESPACHO_ACTIVO=false`, `WG_PAUSA=true`,
`WG_LECTURAS_ACTIVAS=true`, `CHECKOUT_WG_HTTP_ACTIVO=true`,
`CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=true`, `TIENDA_MANTENIMIENTO=false`,
`WG_API_URL`, `WG_API_TOKEN`, `WG_CA_CERT`, `WG_API_TIMEOUT_MS`, conexiones
ERP/back aisladas, `TIENDA_CONTEXTO_SECRET`, origen/CORS de laboratorio y claves
Clerk de prueba. Para Nave: URL de autenticacion, client ID/secret, audience,
POS/comercio, alta, consulta, callback y allowlist, todos confirmados como
sandbox y consumidos solo en backend.

Estos valores no habilitan por si solos los puertos desactivados. No deben
aplicarse a produccion ni guardarse en Git/Vite.

## Procedimiento condicionado para una compra

1. Completar contratos WG/Nave, ficha de entorno, operador, artefactos y ventana
   que no cruce la renovacion de PRUEBA de las 07:30.
2. Verificar por backend `/yo`, CA, identidad `tienda-prueba`, permisos y Nave
   sandbox. Cualquier discordancia detiene el ensayo.
3. Crear contexto de tienda y conservar cookie/CSRF en un unico navegador.
4. Cotizar retiro, cantidad 1, SKU PES autorizado y sin cupon. Aceptar total
   exacto y confirmar V4 dentro de vigencia con una Idempotency-Key persistida.
5. Verificar reserva remota, externalId, pedido local WG y centavos identicos.
6. Preparar una sola operacion Nave mediante la futura ruta autenticada. Timeout
   consulta la misma operacion; nunca crea otra.
7. Pagar una vez con medio ficticio. Retorno/webhook solo despiertan la consulta.
8. El backend verifica identidad, comercio/POS, importe, moneda y estado antes de
   registrar V5. ACK solamente despues del COMMIT.
9. Despachar el mismo cuerpo/operacion a WG. Respuestas ambiguas consultan;
   `pagoGuardado` y `pagadoSinStock` conservan fondos sin aprobar.
10. Cerrar solamente cuando `cobros[]` atribuya el cobro y los contratos de
    documentos identifiquen el comprobante vigente. Conservar evidencia
    sanitizada y no repetir la compra.

## Cronograma hasta el 30/12/2026

| Fecha objetivo | Responsable | Entrega / criterio |
| --- | --- | --- |
| 21-22/12 | WeTECH | Backend contractual, pruebas y revision de seguridad local (esta entrega). |
| 22-23/12 | WG | Entregar los dos documentos faltantes, ejemplos sanitizados y contrato completo de documentos/recibos. |
| 22-24/12 | Nave | Confirmar sandbox, alta/consulta, idempotencia, autenticidad, POS/comercio, importes y medios ficticios. |
| 23-25/12 | WeTECH | Implementar lectores de documentos WG y adaptadores Nave contra contratos confirmados. |
| 24-26/12 | WeTECH | Implementar rutas WG autenticadas de preparacion/estado y frontend DEV V3 -> V4 -> pendiente, sin tocar NG. |
| 26-27/12 | WeTECH | Suite local completa, concurrencia, timeout, duplicados, 409/423/429/503 y regresion NG. |
| 28/12 | Operaciones + WeTECH | Preparar instancia descartable, ficha, secretos sandbox, esquema ya migrado y ensayo en seco sin pago. |
| 29/12 | WG + Nave + WeTECH | Ventana de una compra PRUEBA, conciliacion y evidencia. Debe haber soporte de terceros disponible. |
| 30/12 | WeTECH | Contingencia, cierre de hallazgos y dictamen. No usar esta fecha para descubrir contratos. |

Dependencias de terceros en la ruta critica: documentos WG y contrato Nave deben
cerrarse como maximo el 24/12. Si no, el objetivo realista es validar componentes
aislados y mantener **NO-GO**, no forzar una compra sin atribucion recuperable.

## Riesgos y dictamen

Persisten bloqueos: contratos oficiales faltantes, proveedor Nave real no
implementado, receptor no autenticado, rutas de pago/estado inexistentes,
facturacion no cableada, adaptadores desactivados y ninguna compra integral.
Las pruebas simuladas no validan proveedores ni autorizan una operacion.

**Dictamen: NO-GO para compra completa y para habilitar checkout WG.**
