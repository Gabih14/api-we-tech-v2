# Checkout WG: dirección confirmada y cotización de envío

Revisión del 13/12/2026 sobre NestJS y `Web-WeTECH`, complementaria al
[plan integral del 12/12](plan-migracion-wg-20261212.md).
**Propuesta, sin implementación.** No modifica NG, React, flags, bases, tarifas ni contratos WG.
No hubo consultas a Google/WG/producción ni pagos reales. La regla funcional conservada es
envío gratis desde **10 kg inclusive**, con línea de servicio bonificada al 100%; formatPrice sigue sin centavos.

## 1. Conclusión y flujo actual

NestJS ya recalcula precio de productos/envío, peso y gratuidad, y verifica el SKU de servicio cuando
hay distancia. **No valida que la distancia, zona y punto de entrega recibidos correspondan entre sí**.
No existe una cotización de envío backend persistente ligada a dirección, pin, carrito y vigencia.
El paso WG debe incorporar esa evidencia antes de reservar, sin modificar el contrato de POST /pedido NG.

```mermaid
sequenceDiagram
    participant R as React actual
    participant M as MapsService
    participant G as Google
    participant T as DeliveryConfigService
    participant N as Lecturas NG
    participant B as MySQL back
    participant P as PedidoService NG
    R->>M: POST maps/distance (dirección, pin opcional)
    M->>G: Geocodificación si falta pin; Distance Matrix
    G-->>M: Dirección y distancia
    M-->>R: Texto de distancia, dirección y raw
    Note over R: Confirma mapa; arrastrar recalcula en navegador
    R->>T: GET stk-item/costo/km redondeados + zona
    T->>N: Servicios ENV, precios y moneda
    opt Ningún ENV cubre la distancia
        T->>B: delivery_config y departamentos
        T->>N: SKU configurado y precio MINORISTA
    end
    T-->>R: SKU y costo (sin vínculo persistente)
    R->>P: POST pedido con dirección, costo y servicio
    P->>T: Recalcula SKU usando distancia/zona recibidas
    P->>N: Precio/productos/peso y reserva NG
    P->>B: Pedido, servicio y datos de dirección
```

### React: comprobaciones y pérdidas de información

| Punto                | Evidencia                                                       | Comportamiento actual                                                                                                                                                                         |
| -------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Precarga por CUIT    | `Checkout.tsx:896`, `:924`; `vta_cliente.service.ts:332`        | Precarga dirección/enlace/pin desde consulta pública. Está afectada por la corrección de privacidad pendiente: no mantener esa exposición para conservar el autocompletado                    |
| Distancia inicial    | `CheckoutAdress.tsx:720`, `:760`                                | POST maps/distance con dirección y pin opcional; provincia fija Mendoza, país Argentina                                                                                                       |
| Distancia del mapa   | `CheckoutAdress.tsx:259`, `:362`                                | Al mover marcador utiliza ruta calculada por Google en el navegador, desde STORE_ADDRESS textual; backend usa un place_id fijo. No hay evidencia de equivalencia de ambos recorridos/perfiles |
| Selección del punto  | `CheckoutAdress.tsx:66`, `:371`, `:614`                         | MapSelection contiene address/distanceKm, **no coordenadas**. Se pierden antes de construir el pedido                                                                                         |
| Confirmación         | `CheckoutAdress.tsx:678`, `:820`                                | Confirma dirección formateada y tarifa; la vía de ubicación guardada puede confirmar sin una nueva pregunta (`useSavedLocation`)                                                              |
| Tarifa               | `CheckoutAdress.tsx:515`                                        | Math.round(km), luego GET costo con provincia/departamento de formData. Mover a otra zona no garantiza actualizar esos campos                                                                 |
| Distancia localizada | `CheckoutAdress.tsx:805`                                        | parseFloat del texto de Google quitando “ km”. No usa raw.distance.value para cotizar: metros, coma decimal y formatos localizados pueden interpretarse mal                                   |
| Desarrollo           | `CheckoutAdress.tsx:174`, `:738`                                | Simulación habilitada sólo con DEV: texto 11 km, pero raw ficticio 3640 m. No es evidencia de Google real ni del límite de una tarifa                                                         |
| Invalidación         | `shippingQuote.ts:33`, `:45`; `CheckoutAdress.tsx:592`          | Fingerprint de calle/altura o s/n/ciudad/CP; al editar o mover pin limpia confirmación/costo y usa contadores para descartar respuestas viejas                                                |
| Carrito/peso         | `Checkout.tsx:1107`, `:1111`                                    | Suma (pesoKg o 0) × cantidad en React. Cambiar carrito recalcula gratuidad, pero ShippingQuote no incluye hash de carrito/peso, versión de tarifa ni expiración                               |
| Pedido               | `orderAddress.ts:38`, `shippingQuote.ts:66`, `Checkout.tsx:595` | Envía dirección original separada, texto Maps confirmado, enlace opcional, km/zona/costo y productos + servicio; no envía pin nuevo                                                           |

Un pin movido puede dejar **dirección original, texto Maps, zona tarifaria y enlace guardado distintos**.
No basta agregar dos coordenadas al payload: deben participar en confirmación, cotización e identidad del intento.

## 2. NestJS: cálculo real, NG y persistencia

### Resolución de tarifa

`stk-item.controller.ts:121` → `NgErpAdapter.getCostoEnvio` → `StkItemService.getCostoEnvio:920`
→ `DeliveryConfigService.cotizarEnvio:92`.

1. Valida distancia finita y no negativa. **No la redondea ni la consulta a Google**: usa lo recibido.
2. `NgLecturasEnvio.listarItemsPorDistancia:22` lee `stk_item`, `stk_precio` y moneda relacionada
   de la conexión ERP. Busca patrón `ENV-<n>K-GM-DELIVERY`, con precio MINORISTA válido.
3. Elige el menor n que cubra distancia, desempate por id. **Esta prioridad ENV ocurre antes
   de evaluar provincia/departamento**, no después de elegir zona.
4. Si ninguno cubre, lee `delivery_config` y `delivery_config_departamento` en **back**, sólo activos:
   provincia+departamento, departamento, provincia, global; menor km suficiente y menor id.
   `kms=NULL` es ilimitado, detrás de los rangos numéricos de la misma especificidad.
5. Lee por NG el precio del SKU configurado. Precio en DOL se multiplica por su cotización;
   usa Number y toFixed(2), no la aritmética exacta del intento WG. Sin servicio aplicable falla.
6. Devuelve itemId, descripción, lista, moneda, precioVta, costoTotal, origen y deliveryConfigId.
   No genera identificador de cotización, evidencia de ruta ni fecha de vencimiento.

Evidencia: `delivery-config.service.ts:92`, `:132`, `:161`, `:245`, `:250`; módulo `:24`
registra `LecturasEnvioERP` **siempre con NgLecturasEnvio**. Tener catálogo WG no migra las tarifas.
`delivery_config` contiene configuración propia y credenciales/contactos operativos: no copiarla completa
al navegador ni tratarla como tabla de precios del ERP. No se propone exportar NG para resolver esta dependencia.

### Al crear pedido NG

`pedido.service.ts:172`, `:2148`: si shipping y distancia presente vuelve a resolver tarifa y exige
exactamente **una unidad del único SKU ENV cotizado**. Si distancia falta, conserva compatibilidad antigua
y omite esta verificación; el DTO todavía la hace opcional. Esa excepción no debe heredarse al checkout WG nuevo.

Los productos se leen desde ERP, precios y totales se recalculan. El peso procede de
`parseProductWeightFromDescription(item.descripcion)` (`:224`), mientras el catálogo React usa Peso Neto;
fuentes potencialmente distintas. El servicio ENV se excluye del peso (su K es kilómetros, no kilos).
Peso faltante se trata como cero en este cálculo actual, lo que no demuestra que el producto no pese.
Desde 10 kg aplica ajuste 100% al servicio (`:309`, `:2505`); cupón no descuenta envío (`:2265`).

El total toma envío de productos cuando es positivo y evita sumarlo otra vez (`:389`–`:397`).
Si el neto del servicio es cero usa el fallback de cabecera, que también devuelve cero por peso suficiente;
la seguridad depende de mantener ambas reglas coherentes. Valida importes recibidos contra cálculo (`:405`).
El backend no acepta sin más el costo React; **sí acepta su distancia y zona como insumos**.

Detalle heredado: envío ENV gratuito sin delivery_config añade $1000 sólo al precio nominal registrado,
manteniendo bonificación total (`:56`, `:2510`, `:2570`). No es un cargo adicional al cliente.
No trasladar esta regla a WG automáticamente ni eliminarla de NG en esta integración.

### Datos persistidos hoy

| Destino                       | Guarda                                                                                                                                                                            | Falta para trazabilidad de cotización                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `back.pedido`                 | costo_envio, distancia_envio (DECIMAL 8,2), provincia/departamento, delivery_config_id, método, texto original cliente, ubicación Maps, enlace opcional, observaciones y contacto | Pin, metros verificados, identidad de ruta/origen, versión de tarifa, peso/fuente, huella de carrito, vigencia/confirmación y presupuesto inmutable    |
| `back.pedido_item`            | Servicio como renglón con cantidad/precio/ajuste/subtotal, junto a productos                                                                                                      | Relación inequívoca con la cotización de envío futura; no inferirla sólo por prefijo                                                                   |
| `back.cliente_direccion_link` | Intenta guardar enlace/texto después del pedido                                                                                                                                   | El método del pedido no le pasa el pin nuevo; la entidad admite pin en otros flujos. No confundir ficha reutilizable con snapshot inmutable del pedido |
| ERP NG                        | Flujos actuales de reserva, factura/cobro y datos de cliente                                                                                                                      | No cambiar ni extender sus escrituras para implementar WG                                                                                              |

Referencias: `pedido.service.ts:433`, `:451`, `:669`; `pedido.entity.ts:79` y siguientes;
`create-pedido.dto.ts:139` y siguientes. `cliente_direccion` se arma con campos originales y
`cliente_ubicacion` prefiere dto.direccion: no equivalen necesariamente después de mover el mapa.
No se persisten por el flujo actual todas las piezas que React manda sobre entrega estimada:
no hay columnas para ellas en Pedido ni asignación en la creación revisada.

### Google y errores

`maps.service.ts:53`: sin pin geocodifica y exige calle/altura; con pin salta ese control y usa coordenadas.
Eso verifica rango numérico por DTO, **no pertenencia a zona ni concordancia con dirección textual**.
Devuelve raw del elemento, dirección resuelta y textos; no cotización persistente.
Las llamadas axios no fijan timeout explícito (`:76`, `:112`); errores vuelven como objeto error/detail,
no como contrato estable de disponibilidad. No usar cuerpo Google/err.message como error público futuro.
El constructor requiere GOOGLE_API_KEY; una ausencia puede impedir arrancar el módulo, no sólo cotizar.
Toda prueba local debe usar mocks, no la clave productiva.

## 3. Contrato WG existente para envío

Campos ya disponibles en `wg-contracts.ts:20`, `:46` y mapper `wg-order.mapper.ts:146`–`:199`:

- `items[]`: item, cantidad, precio textual y ajuste. El mapper existente preserva servicio de neto cero
  con precio previo y **ajuste -100**; en React/NG el porcentaje de bonificación se representa como +100.
  No copiar el signo sin pasar por la traducción. Está cubierto por mock `wg-order.mapper.spec.ts:105`;
  aún requiere aceptación real de WG.
- `envio`: modo retira/envio, direccion textual, transporte nullable hasta 20 caracteres y costo textual.
- `cliente`: domicilio/localidad/provincia fiscales, distintos de la entrega cuando corresponda.
- `notas` existe, pero no se propone introducir un protocolo de GPS allí sin acordarlo con Federico.

**Representación propuesta para conservar la línea actual:** un único servicio validado por backend
en items, cantidad 1; el importe efectivo está incluido ahí y **envio.costo="0.00"** para no sumarlo dos veces.
Para envío gratis conservar precio nominal válido y ajuste -100; neto cero.
Para envío pago, línea con importe exacto y sin bonificación de gratuidad. No aplicar cupón al servicio.
`envio.modo="envio"` y dirección confirmada; transporte sólo con código validado/acordado, no convertir
delivery_config_id o texto libre en un supuesto identificador WG.

Alternativa documentada: costo en envio.costo sin renglón de servicio. No se elige para este plan porque
el requisito actual pide conservar la línea; nunca activar ambas representaciones con el mismo importe.
En retiro: modo retira, dirección vacía, transporte null, costo cero y **sin servicio ENV**.

No hay campos WG confirmados para pin, km, cotizacionId, peso, versión de tarifa o JSON de Google.
Se conservan en **back**, no se agregan a envio ni a items WG. Confirmar cómo el local accede al pin
si lo necesita para entregar. No enviar a WG credenciales del delivery, enlaces privados ni respuestas Google.
El pedido sigue requiriendo `reservar:true`, confirmado antes de Nave/instrucciones de transferencia.

## 4. Contrato propuesto React ↔ NestJS (interno de tienda, no WG)

Se proponen operaciones **resolver dirección**, **cotizar**, **confirmar presupuesto/intento**.
Las rutas públicas y autorización se revisarán en su cambio; no se inventan endpoints WG.
No ampliar silenciosamente POST /pedido NG. Versionar el nuevo contrato de checkout WG.

### Entrada para cotizar

```ts
// Propuesta conceptual; no DTO implementado ni payload de WG.
type DireccionEnvioTiendaV1 = {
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

type SolicitudEnvioTiendaV1 = {
  version: 1;
  modo: 'pickup' | 'shipping';
  productos: { sku: string; cantidad: number }[];
  // Medio, lista autorizada, factura y cupón forman parte del presupuesto completo.
  entrega?: {
    direccion: DireccionEnvioTiendaV1;
    pin?: { latitud: string; longitud: string };
    revisionDireccion: number;
  };
};
```

El pin es un decimal canónico de precisión acordada (propuesta: hasta 7 decimales), no importe.
Aceptar desde el adaptador Google sus números y normalizarlos una vez. Validar rangos, finitud y cobertura.
No aceptar costo, km o peso React como autoridad; si se reciben durante transición, son datos de comparación.
Retiro no necesita dirección/pin ni Google. Mantener datos fiscales del cliente en sección separada del
presupuesto general: retirar no elimina requisitos fiscales, y entregar en otro domicilio no pisa su ficha.

### Respuesta y confirmación

NestJS devuelve una cotización almacenada y asociada a identidad/sesión confiable:

```ts
type CotizacionEnvioTiendaV1 = {
  version: 1;
  cotizacionId: string; // opaco; no sustituye autorización
  modo: 'pickup' | 'shipping';
  emitidaEn: string;
  venceEn: string;
  revisionDireccion: number | null;
  huellaSolicitud: string;
  entrega: null | {
    textoConfirmable: string;
    direccion: DireccionEnvioTiendaV1;
    pinConfirmable: { latitud: string; longitud: string } | null;
    distanciaMetros: string;
    kilometrosTarifarios: number;
  };
  pesoTotalMiligramos: string | null;
  moneda: string;
  tarifaBaseCentavos: string;
  bonificacionCentavos: string;
  costoFinalCentavos: string;
  gratuitoPorPeso: boolean;
};
```

Invariantes del contrato propuesto: shipping exige entrega y masa conocida; pickup exige entrega=null
en la respuesta y no admite cobrar servicio. Un pin seleccionado/confirmado no puede perderse ni volver
como null; el backend rechaza una confirmación incompleta. No crear campos WG con estos tipos.
`huellaSolicitud` sirve para consistencia, **no autentica** al usuario.
En retiro todos los importes de envío son cero, entrega=null, no necesita cálculo de ruta; no bloquear
retiro por peso faltante si ese peso no afecta otra regla comercial.
Sólo en ese retiro sin dependencia de peso se admite pesoTotalMiligramos=null; nunca se usa null como cero.

Para retiro, revisionDireccion=null y gratuitoPorPeso=false; no inventar una confirmación geográfica.
El usuario confirma texto/pin final y cotizacionId. La petición de intento lleva ese id y la clave de
idempotencia estable; Nest verifica identidad, vigencia, revisión y carrito, y guarda el snapshot comercial
completo, incluida dirección/cotización, **antes** de enviar ALTA WG. No aceptar sólo `confirmado:true`
sin vínculo con una cotización/backend. No depender de un hash aportado libremente por React.
El id de cotización y la clave de intento son distintos: uno identifica presupuesto, el otro su confirmación.
Reutilizar identidad verificada existente donde corresponda; el contrato no obliga por sí solo a crear
roles ni a cambiar la compra invitada. Si WG conserva invitados, debe acordarse el vínculo confiable de
esa sesión con la cotización; ni CUIT conocido ni id opaco por sí solos acreditan titularidad.

**Persistencia propuesta:** snapshot de envío en back asociado inequívocamente a cotización/intento;
reutilizar la estructura del intento donde alcance, sin diseñar ahora una tabla adicional por cada paso.
La solicitud actual del intento sólo admite productos/medio y rechaza campos extra: se requiere una
**versión nueva de solicitud y huella**, no agregar dirección a JSON ya creado ni romper sus replays.
Guardar identidad del origen de ruta, políticas/versiones, tarifa/config aplicadas, precios y fuente WG,
peso/fuente por SKU, metros y km usados, confirmación, vigencia y referencias al pedido final.
Las migraciones que resulten se diseñan y autorizan después; aquí no se crea ni ejecuta ninguna.
Conservar contacto de entrega verificable (nombre/teléfono del pedido, o destinatario distinto si se
acuerda), dirección fiscal y de entrega por separado, CP/altura/sin número y referencia operativa.
No enviar contactos enmascarados a facturación o reparto. Estos datos se traducen sólo a campos WG
documentados; un destinatario/pin adicional queda en back si WG no tiene representación confirmada.

PII sólo donde sea necesario en back, sin retornarla en consultas por CUIT ni logs. No persistir todo
raw Google. Para soporte exponer evidencia bajo autorización, no datos personales en URL/errores.
Un enlace Maps generado desde el pin confirmado es un dato de entrega; no es prueba de tarifa ni autorización.

## 5. Algoritmo backend propuesto

1. Autenticar/autorizar la identidad y aplicar mantenimiento/límites. Normalizar dirección sin perder
   altura, s/n, CP ni referencias; mantener separadas original escrita y confirmable resuelta.
2. Para shipping, resolver ruta en backend con dirección o **pin final**. Mismo origen/perfil/política
   para todas las cotizaciones; no mezclar Routes del browser con Distance Matrix del servidor como autoridades.
   Comprobar provincia/departamento/cobertura mediante evidencia geográfica, no sólo el texto React.
   Si texto/pin/municipio discrepan, solicitar corrección y nueva confirmación; no cambiar dirección fiscal.
   Google y un clic no demuestran que sea el domicilio del cliente: no prometer esa garantía.
3. Usar metros numéricos válidos del proveedor, nunca parsear su texto localizado. Mantener la regla
   comercial existente de entero más cercano: para metros no negativos, kmTarifa=floor((metros+500)/1000).
   Registrar metros originales y resultado; no cambiar a ceil automáticamente ni descontar km por precisión.
4. Seleccionar servicio con política aprobada. Conservar como referencia la precedencia actual ENV→config,
   pero exigir cobertura de zona válida antes de aplicarla. Confirmar con el negocio si ENV debe prevalecer
   globalmente incluso sobre configuraciones geográficas. No cambiar NG para resolver esta decisión.
5. Leer SKU/precio/moneda de servicio desde WG o fuente comercial expresamente acordada; implementar
   LecturasEnvioERP WG en composición aislada. `delivery_config` propio puede seguir seleccionando
   servicio/zona, pero no usar su credencial ni precio NG como fallback de compra. Sin precio fiable, no cotizar.
   Si moneda requiere conversión, fuente/fecha/tipo de cambio confirmados; nunca multiplicar asumiendo 1.
6. Calcular masa desde SKU/cantidades validados y fuente comercial confiable. Propuesta: enteros BigInt
   en miligramos, umbral **10_000_000 mg**. Sin peso fiable para shipping, no asumir cero ni conceder
   gratuidad por valores React. Confirmar si la regla usa peso neto o embalado y qué productos computan;
   hoy excluye envío y suma peso parseado de los productos. No inferir kg de K en ENV ni de un SKU nuevo.
7. Calcular tarifa, bonificación, impuestos y total en aritmética exacta (centavos enteros o DECIMAL textual),
   misma regla de redondeo que WG. Peso >= umbral: bonificación=base, final=0; conservar servicio una vez.
   Cupón no descuenta flete. Envío gratuito no elimina necesidad de dirección válida y cobertura de reparto.
8. Persistir cotización/snapshot con expiración y versiones; derivar huella canónica en servidor de dirección,
   coordenadas, modo, SKU/cantidades, condiciones comerciales, origen/política y precios. La duración
   de cotización es política local a acordar, **no** sustituye reservaVence ni los 15/20 minutos WG.
9. Al confirmar intento, revisar cotización y versiones. Si cambió precio/tarifa/peso, devolver presupuesto
   nuevo para aceptar; nunca cobrar un monto nuevo silenciosamente. Congelar cuerpo WG coherente e idempotente.
10. Reservar en WG y esperar confirmación vigente antes de habilitar pago. Si no contesta, persistir
    incertidumbre y reconciliar misma identidad; no crear otro intento para esquivar la cotización vencida.

El marcador selecciona el destino que el cliente declara, no una ubicación certificada. El control evita
la manipulación de **distancia/precio**; entregar efectivamente allí sigue siendo responsabilidad operativa.
La versión de cotización debe establecer qué cambios de proveedor/ruta/precio obligan a reconfirmar.

## 6. Invalidación y concurrencia

| Cambio                                       | Dirección confirmada                   | Cotización/intento                                                              |
| -------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------- |
| Calle/altura/s/n/localidad/CP/provincia/país | Invalidar                              | Nueva ruta y tarifa; revocar uso de la anterior                                 |
| Mover pin, incluso con mismo texto           | Invalidar                              | Nueva ruta, zona y tarifa. Pin forma parte de identidad                         |
| SKU/variante/cantidad/peso conocido          | Puede conservarse si no cambió destino | Recotizar peso, gratuidad y total; no usar ShippingQuote antigua                |
| Envío → retiro                               | No requerida                           | Quitar servicio/costo/transportista de nuevo presupuesto                        |
| Retiro → envío                               | Requiere confirmación                  | Nueva cotización shipping, no reutilizar cero de retiro                         |
| Medio/cupón/lista/factura                    | Puede conservarse                      | Recalcular presupuesto completo; no modificar coste efectivo con redondeo React |
| Origen/ruta/tarifa/config/precio/vigencia    | Puede conservarse según política       | Backend rechaza/reemite presupuesto, aun si React no detectó cambio             |
| Respuesta HTTP vieja luego de otra selección | Nunca restaurarla                      | React usa revisión/contador; backend verifica huella y revisión actuales        |

Un hash de dirección sin pin/carrito es insuficiente. No invalidar geocodificación innecesariamente sólo
porque cambió cantidad, pero sí el presupuesto completo. La dirección y la tarifa tienen vigencias distintas.

Después de iniciar reserva, cambiar dirección/carrito no muta el intento existente: nueva confirmación
requiere resolver el intento previo, liberar si corresponde con la futura operación WG autorizada y
crear otro con clave nueva. Si hay pago/reserva inciertos, no habilitar doble compra; reconciliar primero.
El vencimiento local de cotización no prueba liberación remota ni cancelación del enlace Nave.
Las reservas WG vencen en WG; no agregar un cron local para calcularlas.

## 7. Precisión frente al formato sin centavos

No cambiar `formatPrice` (`Web-WeTECH/src/utils/money.ts:15`). Cotización, presupuesto, cuerpo WG y
Nave deben conservar importes exactos y concordantes. React actual también redondea **cálculos**
en `checkoutPricing.ts`/`orderPricing.ts`; separar esos cálculos del formato requiere un cambio propio revisado.

Ejemplo hipotético: servicio $1500,49 se muestra $1500, pero puede ser un cargo exacto de $1500,49.
Tarifa $1500,50 se muestra $1501. Al bonificar ambos son cero, manteniendo su valor nominal/ajuste.
La diferencia entre anunciado y cobrado necesita política comercial/aviso aprobado; no resolverla
redondeando el cobro ni usando la tolerancia WG de $49. No inventar moneda ni IVA del servicio.

## 8. Pruebas necesarias

Pruebas nuevas propuestas, no implementadas por esta tarea. Unitarias con Google/WG simulados,
integración con back descartable y luego aceptación manual autorizada. Cero peticiones reales en esta revisión.

| Caso                                                     | Resultado exigido                                                                                                                       |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Envío pago normal                                        | Metros backend → km más cercano → servicio correcto, precio exacto, una sola línea y total concordante WG/Nave                          |
| Retiro sin domicilio                                     | No Google ni tarifa; sin servicio, envío cero; datos fiscales cuando correspondan                                                       |
| Dirección editada durante cotización                     | Respuesta vieja descartada; backend rechaza id anterior; nueva confirmación requerida                                                   |
| Marcador desplazado                                      | Se conserva pin final hasta pedido/snapshot; ruta y zona salen de ese punto; texto/enlace coherentes                                    |
| Marcador cruza departamento o provincia                  | No tarifa basada en zona anterior; recálculo/validación de cobertura y reconfirmación                                                   |
| Manipular km/costo/SKU/peso/bonificación                 | Backend ignora como autoridad/rechaza inconsistencias; no gratuidad ni tarifa más barata por manipulación                               |
| 9,999 kg / 10,000 kg / 10,001 kg                         | 9_999_000 / 10_000_000 / 10_001_000 mg: pago / gratis / gratis; sin tolerancia flotante                                                 |
| Peso desconocido, variante distinta o cantidades grandes | No cero implícito ni overflow; recotización; retiro disponible si no depende del peso                                                   |
| Servicio ENV con K de kilómetros                         | No suma kilos; servicio duplicado o cantidad distinta de uno rechazados                                                                 |
| Umbral tarifario n±0,5 km                                | Comparación en metros y redondeo acordado; decimales y límites exactos                                                                  |
| Distancia “500 m”, “1,2 km” y texto localizado           | Cálculo usa valor numérico en metros; texto no altera precio                                                                            |
| Dólar/IVA/precio de cuatro decimales                     | Fuente/versiones confirmadas, redondeo exacto, no tipo de cambio 1 por omisión                                                          |
| Gratuidad y cupón                                        | Servicio con bonificación completa, sin aplicar cupón al flete ni doble costo en envio.costo                                            |
| Cambio de carrito 9→10→9 kg                              | Dirección puede seguir confirmada; tres presupuestos coherentes, no cotización vieja                                                    |
| Tarifa/config cambia o se desactiva                      | Presupuesto vencido/reemplazado; no cargo silencioso ni fallback NG                                                                     |
| Google timeout/cuota/denegado/sin ruta/ambigua           | Sin tarifa aprobada, sin reserva ni pago; error estable/sin secretos; retry limitado o retiro                                           |
| Pin inválido/foráneo o dirección s/n                     | Validar rango/cobertura y precisión confirmable; no rechazar s/n sólo por falta de altura ni aceptar un centro de ciudad como domicilio |
| Doble confirmación/reintento/reinicio                    | Misma clave y snapshot: mismo intento y reserva; dirección distinta con clave usada: conflicto                                          |
| Expira cotización con ALTA en vuelo                      | Conciliar, sin otro pedido ni enlace; no borrar evidencia de incertidumbre                                                              |
| Flujo NG con flags WG apagados                           | Mismo contrato, tarifas, bonificación/registro heredado y comportamiento previo                                                         |
| Seguridad                                                | CUIT no devuelve dirección/pin/observaciones; cotizacionId ajeno inaccesible; sin token general en Vite ni PII/raw en logs              |
| DEV con simulación de 11 km                              | Marcado como MOCK; validación real requiere build/entorno sin simulación, API aislada y evidencia propia                                |

Cobertura existente para reutilizar: `maps.service.spec.ts`, `delivery-config.service.spec.ts`,
`pedido.service.spec.ts` y `wg-order.mapper.spec.ts`. La última ya comprueba servicio gratis y ausencia
de doble importe. Son pruebas con mocks: no certifican Google, tarifas WG ni continuidad visual real.

Ejecutadas en esta revisión: **148 pruebas aprobadas en esas cuatro suites**, 0 fallos, 0 omitidas.
Resultado local `.tmp/envios-plan-20261213-tests.json`. No se añadieron pruebas ni se ejecutó la suite
completa. Los escenarios nuevos de la tabla son trabajo posterior, no cobertura ya demostrada.

## 9. Orden mínimo de cambios para el plan integral

| Paso                            | Frontend                                                                                                             | Backend / WG                                                                                                    | Condición para avanzar                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| E0 Seguridad                    | No depender de domicilio público por CUIT; credencial general fuera del browser                                      | DTO CUIT mínimo y acceso acotado. Mantener histórico bloqueado                                                  | Correcciones independientes del checkout; no conservar fuga para habilitar envío             |
| E1 Datos comerciales            | Inventario de campos ya consumidos                                                                                   | Verificar WG ofrece SKU/precio de servicio, pesos y clasificación; back conserva selección/configuración propia | Sin extracción NG automática. Peso y servicio válidos para cotización                        |
| E2 Contrato V1 y cálculo exacto | Adaptador de contrato, sin cambiar formatPrice                                                                       | Resolver dirección/pin/ruta, zona, peso, gratuidad y precio; snapshot cotización autorizado                     | Mocks de fronteras, manipulaciones y errores; decisión nominal +$1000/IVA/transporte cerrada |
| E3 Confirmación del mapa        | Pin final y dirección completa en estado; revisión común e invalidación carrito/ubicación; sin log de raw/domicilios | Revisar huella/vigencia y respuesta normalizada; timeout y errores sanitarios                                   | Ningún pin descartado ni respuesta vieja aceptada                                            |
| E4 Intento y persistencia       | Enviar cotizacionId y misma clave al confirmar                                                                       | Nueva versión inmutable incluye envío/fiscalidad, sin alterar intentos antiguos; MySQL aislado real             | Concurrencia/reinicio/rollback y titularidad probados                                        |
| E5 Reserva y pagos WG           | Esperar reservado; mostrar plazo remoto; luego pago                                                                  | Un único servicio, envio.costo cero, reservar true; resultado incierto bloquea pago                             | No modificar POST /pedido NG ni abrir flags de producción                                    |
| E6 Aceptación                   | Casos envío/retiro, mapa/peso/céntimos y fallos                                                                      | Casos 2/7/8/9/10/11 de matriz WG, más gratuidad e idempotencia                                                  | Evidencia real Google/WG sólo con autorización y sandbox; regresión NG                       |

Objetivo del **15/12**: caso mínimo de envío/retiro con presupuesto backend y reserva PRUEBA antes
del pago, junto con la hoja de flags. Si falta fuente confiable de peso/tarifa, no declarar envío aprobado:
el retiro puede ensayarse de forma independiente y registrar esa limitación. El **19/12 a las 15:00**
debe cubrir también edición de dirección, marcador, gratuidad y fallos; no dar por aprobado todo checkout
por una compra de retiro. Acordar con Federico cambios posteriores al freeze del 16, sin asumir autorización.

Todo va en composición WG aislada con rollout independiente. No reemplazar `NgLecturasEnvio` globalmente
ni endurecer el DTO NG durante la transición; reutilizar funciones puras sólo si regresión demuestra
compatibilidad. La futura migración y endpoints se presentan en cambios pequeños para autorización.
No crear nuevas dependencias de MySQL ERP productivo ni nuevas escrituras de direcciones allí.

## 10. Decisiones que requieren confirmación

1. Peso comercial autorizado por SKU (neto/embalado, precisión y productos que suman) y dónde lo ofrece WG.
   El contrato resumido de items no confirma ese campo; no inferirlo de la descripción como garantía nueva.
2. SKU de servicios y su tratamiento sin stock, lista/moneda/IVA; representación línea+ajuste -100/costo cero
   probada en WG. Sólo usar SKU reales aprobados; no inventarlos para una prueba integrada.
3. Precedencia ENV global frente a zona de delivery_config y cobertura admitida; preservar redondeo al km
   más cercano confirmado por Gabriel, con evidencia en metros.
4. Si el recargo nominal NG de $1000 se conserva o no en WG; no trasladarlo por accidente al cargo real.
5. Código WG de transporte y cómo el local recibe pin/enlace de entrega sin inventar campos WG.
6. Vigencia del presupuesto completo, reglas de actualización tarifaria y política ante precio mostrado
   sin centavos frente al importe exacto de cobro. No cambiar formatPrice para resolverlo sin autorización.
7. Origen único y perfil de ruta, validación de cobertura y procedimiento para dirección s/n/pin sin calle.
8. Credenciales Google de ensayo separadas; las del browser pueden ser publicables con restricciones
   de uso apropiadas, la general de API y la clave backend no deben llegar al browser. No confundirlas.

La fecha de reapertura 1/1–2/1 y las preguntas B1–B11 continúan como pendientes en el plan del 12/12;
esta ampliación no las resuelve ni autoriza activación.
