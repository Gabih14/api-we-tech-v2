# Recorrido HTTP V3 → V4 → pedido WG local

Implementación local. Sin activación, migración ejecutada, reservas reales ni pagos.

## Contrato

- `POST /checkout-wg/v1/cotizaciones` y `/revalidar`: V3 existente, sin cambios.
- `POST /checkout-wg/v1/intentos`: `Idempotency-Key` de 16–128 caracteres y body
  `SolicitudIntentoPresupuestoWg` versión 2 existente (cotizacionId, solicitud y
  cliente). No admite precios ni propietario suministrados por el navegador.
- `GET /checkout-wg/v1/intentos/:id`: vista local, no consulta WG ni inserta pedidos.
- `POST /checkout-wg/v1/intentos/:id/conciliar-reserva`: consulta con el externalId
  persistido; jamás otro ALTA. Repara el pedido local si la reserva está confirmada
  y sigue vigente.

Autenticación: `TiendaGuard` de V1 con cookie HttpOnly firmada y propietario
derivado del contexto. Los POST exigen Origin permitido y `X-Tienda-CSRF`.
Es identidad de invitado vinculada a ese navegador; no prueba titularidad fiscal
de un CUIT ni vincula automáticamente la compra a Clerk. Tokens READ/WRITE no
sustituyen este contexto. Otro propietario obtiene 404. Respuestas `no-store`,
sin cliente, payload remoto, claves, tokens, enlaces de pago ni instrucciones.

La vista agrega `pedidoId` (null mientras no existe). `puedeCobrar` y
`compraHabilitada` siguen siendo false. No hay endpoint de pago.

## Persistencia y recuperación

V4 conserva el hash de propietario, UNIQUE de clave por propietario, huella del
contenido y UNIQUE de externalId derivado del presupuesto. Cambiar presupuesto o
cliente con la misma clave es conflicto. Cotización usada con otra clave tampoco
crea un segundo intento. El lease persistido arbitra el único ALTA; una caída o
timeout exige consultar el mismo externalId. Un 404 durante conciliación no
habilita una segunda reserva. El cliente HTTP no agrega reintentos de POST.

Después de registrar la reserva, la materialización bloquea el intento en `back`,
inserta `pedido` con `erp_camino=WG` y enlaza `checkout_wg_intento.pedido_id` en
la misma transacción. El vínculo tiene UNIQUE y FK RESTRICT. No adopta pedidos
preexistentes por coincidencia de externalId. Los reenvíos usan el vínculo.
Si falla antes del commit, se revierten pedido y enlace. Si se pierde el ACK del
commit, se recupera el enlace persistido. La reserva remota no participa en una
transacción distribuida: si falla materializar, queda el intento reservado para
reintentar; nunca se compensa reservando otra vez. Si ya venció, no se materializa
ni habilita pago y se conserva el intento para trazabilidad.

El pedido guarda identidad del cliente, email, propietario, medio y entrega del
snapshot congelado. Líneas, IVA, ajustes, peso, dirección estructurada y envío
exacto permanecen en ese snapshot; no se crean `PedidoItem` NG ni comprobantes,
clientes ERP, movimientos de stock, cobros ni eventos financieros.

Importe autoritativo: `pedido.total_wg_centavos DECIMAL(32,0)` como string, igual
al del intento. `pedido.total` queda NULL para WG: no contiene un total truncado
ni cero ficticio. Para NG conserva INT y sus valores. Ningún consumidor legado
debe usar `pedido.total` para pagar un pedido WG. Los lectores/pagos WG futuros
deben usar el intento y los centavos exactos; no reutilizar la generación Nave NG.

## Migración manual pendiente

`migrations/20261218_checkout_wg_pedido_local.sql`, NO ejecutada:

- amplía exclusivamente la nulabilidad de `pedido.total` y agrega centavos WG;
- CHECK separa representación monetaria NG/WG;
- agrega pedido_id, UNIQUE y FK a checkout_wg_intento;
- no modifica filas NG, outbox, productos ni el esquema financiero V5.

Requiere esquema back actual con `pedido.total INT NOT NULL`, tablas InnoDB y
V4 instalada. El guard exige `we_tech_checkout_test`, MySQL 8.0.46, UUID y hostname
esperados, ausencia de pedidos WG y ausencia de las columnas nuevas. No utilizar
la base de fase C para este cambio ni ejecutar con `--force`. DDL hace commit
implícito: ante error parcial, detenerse y revisar SHOW CREATE; no reejecutar a
ciegas. Debe probarse en otro MySQL descartable antes de cualquier despliegue.

Permisos del recorrido: SELECT/INSERT/UPDATE en checkout_wg_intento (locks y
transiciones); SELECT/INSERT en pedido. No necesita UPDATE de pedido ni permisos
ERP. Los permisos financieros V5 son una cuestión separada y no se modificaron.

## Registro y bloqueo por defecto

`CHECKOUT_WG_HTTP_ACTIVO` es nuevo, default false: no se registran rutas ni
entidades de esta etapa en la aplicación NG normal. La habilitación exige
APP_ENV=test y ERP_SOLO_LECTURA=true. El servicio además exige mantenimiento
apagado, WG_API_ACTIVA=false y WG_DESPACHO_ACTIVO=false. No es una receta de
activación productiva. No se cambiaron variables de entorno.

El módulo instala `ReservaWgDeshabilitada` por defecto: incluso habilitando las
rutas no se efectúan reservas reales. Hay una segunda llave explícita,
`CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS`, default false, para seleccionar el adaptador
`ReservaWgHttp` mediante DI. Exige el primer flag, APP_ENV=test y ERP bloqueado;
no se activó ninguna de las dos llaves. El adaptador exige además
/yo con tienda-prueba/origen tienda/permiso pedidos,
externalId test- y preconsulta inequívoca antes del primer ALTA. Puede servir
múltiples intentos; la exclusividad durable la conserva V4, no un booleano global.
TLS y cabecera privados siguen siendo responsabilidad del WgApiClient existente.
El bloqueo de arranque WG_API_ACTIVA=true se conserva.

## Conexión posterior a V5 / Nave

El punto de integración es el intento existente (id, externalId, pedidoId,
totalCentavos y reservaVenceEnMs), no otra tabla financiera. El coordinador
CheckoutWgPagoService debe seguir reclamando la preparación con
iniciarPreparacionPago, que exige reserva vigente. Antes de llamar al futuro
adaptador debe comprobar que pedidoId fue materializado. La evidencia verificada
se entregará a registrarVerificado de V5, conservando la identidad de proveedor.

Pendientes: validación MySQL de esta migración/materialización, reparación y
ensayo financiero ya diagnosticados con autorización separada, autorización para
activar las reservas de ensayo, adaptador Nave sandbox y su verificador, despacho V5 y
conciliación factura/cobro. No se reimplementó V5 ni se conectó al webhook legado.

## Validación local

Pruebas HTTP con guard/contexto/CSRF reales y servicios simulados; pruebas V3/V4
con transacciones en memoria (concurrencia serializada, rollback y ACK perdido);
pruebas del adaptador con cliente simulado. No demuestran locks, FK, CHECK ni DDL
reales de MySQL. Tampoco validan contratos reales WG/Nave.

Resultado: 15 suites seleccionadas, 422 pruebas aprobadas (incluye 31 nuevas),
TypeScript sin errores y `git diff --check` sin errores. Después de ajustes de
tipado y del registro condicional se volvieron a ejecutar las suites seleccionadas.
ESLint de los seis archivos nuevos de código/pruebas: sin errores. La revisión
extendida también detectó reglas incumplidas preexistentes en config/intento;
no se hizo una limpieza general ajena al recorrido.

## Archivos de esta entrega

Nuevos:

- `src/erp/checkout-wg/checkout-wg-http.controller.ts`
- `src/erp/checkout-wg/checkout-wg-http.service.ts`
- `src/erp/checkout-wg/checkout-wg-http.module.ts`
- `src/erp/checkout-wg/checkout-wg-http.spec.ts`
- `src/erp/checkout-wg/reserva-wg-http.adapter.ts`
- `src/erp/checkout-wg/reserva-wg-http.adapter.spec.ts`
- `migrations/20261218_checkout_wg_pedido_local.sql`
- este documento.

Modificados:

- `src/app.module.ts`: registro condicional, cerrado por defecto.
- `src/main.ts`: permitir cabecera Idempotency-Key en CORS.
- `src/erp/erp.config.ts`: validar el nuevo flag y excluir producción.
- `src/erp/checkout-wg/checkout-wg-intento.entity.ts`: vínculo pedido_id.
- `src/erp/checkout-wg/checkout-wg-intento.service.ts`: materialización transaccional.
- `src/erp/checkout-wg/checkout-wg-reserva.spec.ts`: regresiones del puente y persistencia.
- `src/erp/checkout-wg/ensayo/fuente-memoria.ts`: simulación de pedido, rollback y ACK perdido.

Los documentos/herramientas V5 previamente sin versionar no forman parte de esta
entrega y se conservaron sin cambios. No se creó commit ni se ejecutó push.
