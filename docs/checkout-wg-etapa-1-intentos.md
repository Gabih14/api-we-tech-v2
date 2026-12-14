# Checkout WG: primera etapa local

Fecha: 12/12/2026. Base del análisis: [mapa NG → WG](checkout-ng-wg-mapa-y-plan.md).
Esta etapa prepara persistencia y transiciones internas. **No implementa todavía un checkout WG utilizable**.
No incorpora endpoint, provider en AppModule, worker, cron, llamadas HTTP, enlaces Nave ni instrucciones bancarias.
El checkout NG, sus movimientos de stock y el formato visual de React quedan intactos.

## Archivos y persistencia

Código: `src/erp/checkout-wg/checkout-wg.types.ts`, `checkout-wg.quote.ts`,
`checkout-wg-intento.entity.ts`, `checkout-wg-intento.service.ts` y `checkout-wg.spec.ts`.
Se reutilizan los mapeadores puros existentes `wg-catalogo.mapper` y `wg-d2.mapper`.

Única tabla nueva: **`checkout_wg_intento`**, conexión lógica `back`, aislada de pedido/NG/outbox.
Migración manual: [`20261212_create_checkout_wg_intento.sql`](../migrations/20261212_create_checkout_wg_intento.sql).
**No ejecutada.** Actualmente admite exclusivamente una base nueva y vacía
`we_tech_checkout_test`, MySQL 8.0.46, con UUID y hostname previamente aprobados.
No requiere aplicar las migraciones de outbox o proyección D2 para este ensayo independiente.
No constituye una migración autorizada para el esquema de producción.

| Columnas                                      | Tipo / propósito                                                |
| --------------------------------------------- | --------------------------------------------------------------- |
| `id`                                          | CHAR(36), PRIMARY KEY, UUID local                               |
| `ambito_hash`, `clave_hash`, `solicitud_hash` | CHAR(64), SHA256; UNIQUE sobre `clave_hash`                     |
| `external_id`                                 | VARCHAR(64), UNIQUE; prefijo obligatorio `test-` en esta etapa  |
| `estado`                                      | VARCHAR(24), CHECK con los diez estados locales                 |
| `solicitud`, `cotizacion`                     | JSON NOT NULL; carrito normalizado y cotización inmutable       |
| `total_centavos`                              | DECIMAL(32,0), positivo; TypeScript **string**                  |
| `reserva`, `pago`, `error`                    | JSON nullable; operaciones, evidencia resumida y error separado |
| `creado_ms`, `actualizado_ms`                 | BIGINT UNSIGNED; TypeScript string, reloj MySQL                 |

InnoDB, textos comerciales utf8mb4_unicode_ci; identificadores/hashes/estado ASCII binario.
Sin FK a tablas operativas, triggers ni índices de polling: no hay sincronización automática.
Los CHECK protegen estado, importe y prefijo; las relaciones semánticas JSON/estado las controla
el servicio, **no** un conjunto completo de constraints SQL. Debe impedirse el acceso DML ajeno al servicio.

## Estados e invariantes

Son estados **locales**, no nuevos estados inventados para la API WG.

| Estado              | Significado / siguiente paso permitido                                               |
| ------------------- | ------------------------------------------------------------------------------------ |
| `COTIZADO`          | Productos cotizados; puede reclamar una reserva mientras la cotización esté vigente  |
| `RESERVANDO`        | Un proceso obtuvo permiso local para ALTA; todavía no hay confirmación remota        |
| `RESERVA_INCIERTA`  | Sólo conciliación/consulta; no repetir ALTA suponiendo que falló                     |
| `RESERVADO`         | Respuesta WG `reservado`, identidad coincidente y vencimiento verificable futuro     |
| `RESERVA_RECHAZADA` | Rechazo explícito 422 `noHay`, sin señales de dinero guardado                        |
| `VENCIDO`           | Cotización o reserva vencida sin preparación de pago en curso                        |
| `INICIANDO_PAGO`    | Permiso local único para preparar pago, sólo con reserva vigente                     |
| `PAGO_INCIERTO`     | Puede existir intención remota; sólo conciliación, aunque venza la reserva           |
| `PAGO_PREPARADO`    | Referencia de intención/instrucciones preparadas, **no pago acreditado**             |
| `REVISION`          | Contradicción contractual, histórico, dinero observado o caso que exige intervención |

Cada operación persiste token de generación, modo (`ALTA`, `PREPARAR` o `CONSULTA`),
lease local de 30 segundos y hash de su resultado. No representa una cola de despacho.
Los métodos de reclamación devuelven `adquirido:false` cuando no corresponde una transición.
Ningún método genera pagos, enlaces ni instrucciones por sí mismo.

Invariantes:

- Pago online y transferencia comparten la barrera de reserva confirmada y vigente.
- `recibido` no confirma reserva; `facturado`/`entregado` no autorizan otro pago.
- `caminoViejo:true`, identidad remota incompatible y contratos inválidos llevan a revisión.
- No hay fallback NG, ni descuento local de stock, ni actualización de `pedido.estado`.
- Timeout/503/429 no demuestran fracaso remoto. Se conserva incertidumbre; 404 no crea otro pedido.
- Un token anterior no puede sobreescribir la generación actual. Un resultado idéntico es replay;
  otro resultado para el mismo token ya finalizado produce conflicto.
- El vencimiento es **perezoso**, al operar/consultar: no existe tarea programada.
  Lease de reserva agotado → incierta; preparación de pago agotada → pago incierto;
  pago preparado cuya reserva vence → revisión, conservando la referencia.
- Una intención incierta no se elimina por vencimiento. No se infiere devolución, liberación ni pago aplicado.

`REVISION` no incluye aún panel, alertas ni resolución administrativa. Los tokens no se devuelven
en consultas normales y los errores guardan códigos/HTTP controlados, no cuerpos completos.

## Idempotencia y concurrencia

`crear(ambito, clave, solicitud, snapshot)` exige clave ASCII de 16–128 caracteres.
El ámbito debe proceder de una **identidad autenticada confiable** cuando se conecte una API;
un hash de un valor aportado libremente por el cliente no es autorización.

Se normalizan SKU/cantidades, se agrupan SKU repetidos y se ordenan. El hash canónico del
carrito incluye el medio de pago. La clave persistida deriva de dominio de versión + ámbito + clave.
El mismo intento devuelve id, externalId y cotización originales; no renueva precios ni vigencia.
La misma clave/ámbito con otro contenido produce conflicto. Otro ámbito no puede consultar el id (404).

La creación guarda intento y cotización en una transacción. **UNIQUE** arbitra inserciones simultáneas
cuando aún no existe fila; la lectura previa por sí sola no basta. Se reintenta hasta tres veces
exclusivamente ante duplicado/deadlock/timeout de lock local. Las transiciones usan transacción y
`pessimistic_write`/`SELECT FOR UPDATE` sobre la fila, no un mutex en memoria.
El reclamo devuelve token sólo al ganador. Las transiciones distintas de creación pueden devolver
errores de lock al llamador: no poseen el bucle de tres reintentos de `crear`.

La garantía requiere MySQL/InnoDB real, índices presentes y clientes que reutilicen la clave.
Con claves distintas se pueden crear intentos distintos para el mismo carrito: no es una deduplicación
global de compras. La integración HTTP futura debe definir almacenamiento/reutilización de clave y ámbito.
No existe garantía distribuida sobre WG/Nave hasta integrar sus contratos de idempotencia y conciliación.

## Cotización exacta: alcance y límites

Implementado: snapshot **aportado por futuro lector backend confiable**, lista MINORISTA,
misma moneda, SKU visible/comprable, disponibilidad suficiente y cantidades enteras positivas.
No se realiza aquí la consulta del catálogo. El snapshot no puede provenir del navegador sin verificar.
Precios textuales hasta cuatro decimales, cálculo BigInt, subtotal por SKU agregado redondeado
half-up al centavo y suma exacta; total máximo `10^32-1` centavos.
Disponibilidad decimal textual hasta seis decimales; un valor numérico fraccionario no es aceptado
como evidencia exacta. Se rechazan datos inválidos y duplicados en el snapshot.

La vigencia máxima de cotización es 30 segundos desde observación: **política local**, no duración
de reserva WG. Reenvíos no la extienden. Vencimiento remoto exige fecha válida con zona o el formato
Mendoza documentado `YYYY-MM-DD HH:MM:SS` interpretado -03:00; nunca se inventan minutos faltantes.

Pendiente: confirmación real del precio aplicable, impuestos/factura A/B, descuentos/promociones,
cupones, flete, moneda WG ↔ Nave y regla de redondeo aceptada por Federico. El alcance persistido
`PRODUCTOS_SIN_AJUSTES` **no es el total fiscal/comercial final apto para cobrar**.
No se agregan ajustes cero para ocultar información faltante. No hay mayorista en esta etapa.
El formato React sin centavos es una decisión funcional conservada; antes de cobrar debe resolverse
qué se anuncia cuando el importe exacto contiene centavos (por ejemplo $10,01 mostrado sin ellos).

El mapper ALTA existente usa `number` para centavos: el puente futuro debe imponer límites seguros
o adaptar explícitamente esa representación. Nunca convertir indiscriminadamente este DECIMAL a Number.

## Evidencia y validación pendiente

Resultados locales de implementación: **57 pruebas nuevas**, suite backend **969 aprobadas,
0 fallos, 43 omitidas** (integraciones de motor existentes). TypeScript `--noEmit --incremental false`
aprobado. Las pruebas nuevas usan transacciones en memoria serializadas, reloj y respuestas simuladas.
Eso prueba reglas, **no** locking/aislamiento/constraints de MySQL.

Herramienta adicional de ensayo manual: `scripts/checkout-wg-prueba/verify.cjs` y su Dockerfile.
No arranca Nest, no importa AppModule, no carga .env, no usa WG/Nave. Guarda fixtures en una base exclusiva.
Su verificación sintáctica no equivale a una ejecución contra motor. No está incluida en las 57 pruebas.
Procedimiento y matriz de integración: [MySQL 8.0.46 aislado](checkout-wg-etapa-1-mysql-prueba.md).
**No se ejecutó esta migración ni este ensayo real durante la preparación.**

## Cambios posteriores para integrar reservas (no implementados)

1. Confirmar con Federico fixtures reales ALTA/consulta, identidad, vencimiento, rechazos,
   respuestas ambiguas e idempotencia por externalId; verificar `/yo` antes de cualquier credencial de escritura.
2. Cerrar cotización comercial final y solicitud versionada con cliente, factura, envío y ajustes.
   Esos campos deben formar parte de la identidad inmutable antes de ALTA; hoy sólo hay carrito/medio.
3. Definir clave del navegador y ámbito de identidad verificable, autorización y controles de mantenimiento;
   conectar el servicio mediante módulo/ruta aislados, sin cambiar el camino NG por defecto.
4. Diseñar atomicidad entre intento y despacho persistente, y recuperación tras crash. **Esta etapa no cambia
   outbox ni sus tipos**. No insertar un ALTA sin presupuesto final confirmado ni enviar desde una transacción abierta.
5. Integrar adaptador de reserva: persistir permiso, enviar fuera de la transacción y registrar evidencia;
   reconciliar por identidad antes de reintentar cualquier efecto remoto. Histórico NG nunca es operable WG.
6. Integrar Nave/transferencias sólo después de confirmación vigente, con idempotencia remota, consulta de
   intención incierta y verificación de importe/moneda/identidad. Reserva confirmada no prueba pago cobrado.
7. Preparar revisión humana, observabilidad sin PII/secretos y pruebas de fallos entre cada escritura/efecto.

Rollback de código: dejar la tabla dormida. No borrar filas ni recrear claves para resolver incertidumbre.
Antes de producción hacen falta otra migración dirigida/revisada y autorización independiente; no reutilizar
quitando guards la migración de ensayo.
