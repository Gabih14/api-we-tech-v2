# E1-2D2.1 — Contratos internos WG, sin conexión al despacho

Implementación local autorizada de contratos, DTO, mapeadores puros y pruebas
unitarias. No se conectan al adaptador activo, outbox, controladores, cron,
persistencia ni checkout. No cambia `ResultadoPedidoERP` ni los contratos NG.
`wg-contracts.ts` sólo reexporta tipos D2; no registra consumidores de runtime.

## Archivos y representación

- `src/erp/wg/wg-d2-contracts.ts`: DTO de pedido, documentos, consulta de
  comprobante vigente, solicitudes y resultados.
- `src/erp/wg/wg-d2.mapper.ts`: validación, proyección limitada de campos,
  comparación exacta de decimales y clasificación de respuestas.
- `src/erp/wg/wg-d2.mapper.spec.ts`: ejemplos MOCK_LOCAL, no respuestas reales.

Se reutilizan los cinco estados ya documentados: recibido, reservado, facturado,
entregado y cancelado. Un estado desconocido requiere revisión, no se convierte
en pendiente ni cancelado. Cada campo conocido distingue AUSENTE, NULO, INVALIDO
y VALIDO; los esquemas pendientes usan NO_CONFIRMADO. Las incidencias incluyen
sólo nombres de campos controlados, nunca mensajes remotos ni cuerpos completos.
Los campos ajenos a la proyección se descartan, incluidos cliente y tokens.

El DTO conserva estado de reserva informado, fecha textual, duración, vencida
y pago a verificar de manera independiente. No calcula vencimiento, no supone
zona horaria, ni transforma una fecha no interpretada en una decisión operativa.
VALIDO para una fecha significa texto no vacío, no fecha/zona horaria validada.
La coherencia temporal y entre flags queda pendiente del contrato real.

Los documentos conservan tipo, comprobante, número, total, CAE y vencimiento del
CAE cuando se informan. Para utilizar una identificación documental se exige
tipo y comprobante; si faltan, la proyección queda en revisión. Su existencia
no acredita por sí sola aceptación fiscal ni vigencia: se conserva caePendiente.

## Precisión y dinero

Los importes decimales en texto se conservan exactamente, incluidos escala y
ceros. Se admiten decimales con signo sin asumir una precisión fiscal de dos
decimales. La comparación usa enteros BigInt temporales, sin Number ni redondeo;
el resultado público sigue siendo texto serializable por JSON.

Se admiten números JSON sólo si son enteros seguros; fracciones, números no
finitos, enteros inseguros y -0 numérico se rechazan. Una fracción JSON ya
parseada pudo perder información: convertirla a string no la recupera. No se
agregó un parser HTTP de JSON sin pérdida: los contratos recibirán `unknown`
y fallarán de forma explícita ante valores numéricos no exactos. Confirmar con
WG qué identificadores/importes devuelve como texto antes de integrarlos.
No se admiten espacios, coma decimal ni notación exponencial en texto; esos
formatos requieren contrato explícito, no una conversión silenciosa.

Identificadores textuales, números de comprobante y CAE preservan ceros. Los
identificadores numéricos sólo se convierten a texto si son enteros seguros.
`pedido.id` sigue sujeto al contrato numérico documentado: no se acepta una
cadena como sustituto del ID sin confirmación de WG.

`situacionSaldo` describe exclusivamente una relación aritmética con el total
informado: DESCONOCIDA, SIN_SALDO, PENDIENTE, PARCIAL, SALDO_A_FAVOR o
INCONSISTENTE. No significa pedido pagado, operación propia aplicada, moneda
confirmada ni aprobación local. La moneda permanece NO_CONFIRMADA_POR_ESTE_CONTRATO.

Una NC informada es un documento. `aDevolver` tiene esquema aún no confirmado:
se conserva su presencia/forma y, si es un decimal exacto escalar, ese texto como
`decimalObservado`, sin afirmar que representa importe devuelto. Un objeto
desconocido no se copia crudo. `dineroDevuelto` siempre queda
NO_ACREDITADO_POR_ESTE_CONTRATO, no false: desconocido no equivale a no realizado.
El cobro observado conserva su número, sin atribuirlo a una operación NAVE propia.

## Históricos y documentos reemplazados

El contexto local es obligatorio. Si el pedido local es NG o la respuesta trae
caminoViejo:true, el DTO es HISTORICO_NG y sus mutaciones están PROHIBIDAS_HISTORICO.
La marca remota se conserva separadamente; no se reescribe el camino local ni se
promueve un NG porque WG omita o niegue la marca. Las fábricas de solicitudes
rechazan históricos, identidad cruzada, ID/estado no verificables y marcas
históricas inválidas. Para WG, NO_AUTORIZADAS_POR_ESTE_CONTRATO recuerda que crear
un DTO no autoriza ejecutarlo ni sustituye las comprobaciones financieras D2.

La consulta de comprobante vigente separa `original` y `vigente`, conserva
`numeroReusado` y exige externalId en su contexto. No busca por número X solo.
El externalId consultado no se presenta como identidad ecoada por el servidor:
la respuesta documentada no garantiza tal eco. `pases` conserva presencia/forma
con NO_CONFIRMADO: falta el esquema exacto de cada elemento. Lo mismo ocurre
con formatos no documentados de NC/reemplazaA, que no se inventan como válidos.

## Solicitudes y clasificación

| Operación documentada | Preparación D2.1 | Pendiente |
| --- | --- | --- |
| POST /api/servicio/pedidos/tienda/:externalId/liberar | DTO interno con `contratoCuerpo:PENDIENTE_CONFIRMACION`; no crea un cuerpo `{}` | Cuerpo, repetición, prueba de reserva liberada y carreras |
| POST …/cancelar | DTO con motivo de 3–300 caracteres Unicode, contenido preservado; mínimo significativo tras quitar espacios sólo para validar | Idempotencia remota, efectos fiscales y evidencia de finalización |
| GET …/:externalId | Proyección tipada del pedido | Tipos/ausencias reales, versión y consistencia entre campos |
| GET …/:externalId/factura | Documento interno tipado reutilizable | Envoltura HTTP exacta: no se inventó un mapper de endpoint |
| GET /api/servicio/comprobantes/vigente | Mapper original/vigente; externalId obligatorio como contexto | Esquema de pases y verificación de pertenencia de documentos |

Los resultados distinguen EXITO, RECHAZO, AMBIGUO, REVISION, REINTENTABLE y
BLOQUEADO. EXITO significa consulta con identidad verificable y sin incidencias
detectadas en los campos informados; no que todos los campos opcionales existan
ni que la respuesta permita aprobar un pedido. Se preservan las señales de
camino viejo, pago guardado, pago sin stock y sin pedidos simultáneamente.

Sin respuesta, redirecciones, éxitos no documentados y 5xx genéricos son ambiguos
en escritura. Un JSON 200 sin identidad también. Permisos/configuración bloquean;
ocupado/sinBase y 429 requieren espera; 409/422 no autorizan reenvío igual; un
404 nunca propone crear un pedido. Un 200 de liberar/cancelar queda REVISION:
`cancelado` solo no prueba un efecto único ni un reintegro. No se presupone
repetición segura. `reenvioAutomatico` es false para todos los resultados.
No se implementan temporizadores, Retry-After, reintentos ni despacho en D2.1;
el transporte/worker existente permanece intacto.

## Base documental y confirmaciones con Federico antes de D2.2

Fuentes revisadas en el diseño previo: «Tarea para Gabriel - tienda web y WeTECH
Gestion», sección de API; «20261207 - Gabriel - Prueba de la tienda con WeTECH
Gestión»; «20261207 - Gabriel - Pedidos de antes del cambio». Los documentos
posteriores amplían históricos y vencimiento; los ejemplos de tests no prueban
qué versión WG está ejecutando. Las guías D0 y D1 se conservan como antecedentes.

Confirmar antes de integrar persistencia o automatización:

1. Fixtures sanitizados vigentes para los tres GET y ambas mutaciones; tipos,
   null/ausencias, unidades monetarias, precisión, fechas/zona horaria y versión.
2. Cuerpo de liberar e idempotencia de liberar/cancelar, incluida la NC tras
   timeout o concurrencia. No está documentada una clave que podamos inventar.
3. Esquema de NC, reemplazaA, pases, aDevolver y evidencia de dinero efectivamente
   devuelto. Número reutilizado y pase X→A/B no deben atribuir otra venta.
4. Evidencia de aplicación de un cobro concreto frente a cobro parcial/local;
   saldo cero y cobro.numero no acreditan nuestra operación.
5. Reglas ante pago/entrega simultáneos, reserva vencida y pagoAVerificar;
   cuándo se puede cancelar desde tienda y cuándo interviene Administración.
6. Identificación inequívoca de WG PRUEBA antes de cualquier prueba externa;
   esta fase no la consulta ni autoriza mutaciones.

D2.2 requiere autorización separada. No se agrega tabla, migración, outbox,
endpoint, worker ni cron. No se cambia el checkout, los flags activos ni NG.

## Validación local ejecutada

- Suite nueva: **104 pruebas unitarias** incluidas en la corrida final.
- Jest completo: **63 suites y 809 pruebas aprobadas**, cero fallos.
- Integración MySQL/MariaDB: **una suite y 27 pruebas omitidas** al dejar vacíos
  `ERP_OUTBOX_MYSQL_BIN` y `ERP_OUTBOX_MARIADB_BIN` en el proceso de tests.
  No se ejecutaron migraciones ni pruebas sobre bases existentes/descartables.
- `tsc -p tsconfig.build.json --noEmit --incremental false`: correcto.
- Reexportación en `wg-contracts.ts`: comprobado que emite el mismo JavaScript
  que HEAD; sólo cambia información de tipos. Alcance Git: cinco archivos.
- `git diff --check`: correcto. Reporte ignorado `.tmp/d2-1-jest.json`.

Los casos cubren estados, ausencia/null/tipos inválidos, identidad cruzada,
históricos, importes muy grandes/fracciones exactas, números JSON inseguros,
saldo parcial, NC sin reintegro, comprobantes reemplazados/número reutilizado,
motivo Unicode y clasificación HTTP sin habilitar reenvíos. Los tests de red
existentes utilizan servidores HTTP simulados locales; no son pruebas WG reales.

Para repetir únicamente los contratos nuevos, sin red ni base:

```powershell
pnpm exec jest --runInBand --runTestsByPath src/erp/wg/wg-d2.mapper.spec.ts
```

No se hicieron commits, push, deploy ni cambios en D2.2. Los contratos remotos
siguen pendientes de validación autorizada en WG PRUEBA.
