# E1-2B: integración interna con WG

`ErpModule` registra el cliente WG y su adaptador para uso interno. El resolver
y el checkout siguen operando con NG. `WG_API_ACTIVA=true` se rechaza al arrancar.
E1-2B no agregó controlador ni despacho. El código vigente incluye el worker
y los reintentos internos de E1-2C, separados del checkout público.

## Transporte y operaciones

- `WG_API_URL` acepta el origen HTTPS con o sin el sufijo `/api/servicio`.
  HTTP se limita a loopback para las pruebas locales.
- `WG_API_TOKEN` se suministra como secreto de backend en
  `X-Wetech-Service-Token`. `WG_CA_CERT` es la ruta a la CA PEM privada si el
  servidor la usa. El cliente valida el certificado y el nombre del servidor.
- `WG_API_TIMEOUT_MS` tiene un valor predeterminado de 5000. El cliente no
  sigue redirecciones. Los errores de transporte y los datos sensibles de la
  configuración no se propagan al consumidor.
- Operaciones internas: `POST /pedidos` con `reservar: true`, consulta
  `GET /pedidos/tienda/:externalId` y lectura de ítem por ID (incluida la ruta
  `/items/por-id` para códigos con barra).
- Un alta sólo lleva el pago pendiente. El mapeo usa subtotales calculados por
  la tienda, conserva el importe final al centavo y distingue el costo
  adicional de envío de un ítem virtual ya incluido. El cupón identifica el
  descuento aplicado en el importe de línea. La outbox E1-2C conserva en los
  reintentos el cuerpo y el `externalId` originales.
- Se distinguen configuración, rechazo definitivo, falla recuperable, resultado
  ambiguo y pago guardado. En errores HTTP se conserva el estado, el detalle
  sanitizado y `Retry-After` si está presente. Un POST que pierde la respuesta
  o recibe un éxito sin identidad verificable se considera ambiguo.

## Lecturas y pendientes de contrato

El checkout NG usa su adaptador para ítems y atributos. `DeliveryConfigService`
obtiene ítems virtuales y precios mediante `LecturasEnvioERP`. Su proveedor NG
mantiene la selección SQL, y las prioridades, tarifas, conversión y redondeo
siguen en el servicio de cotización. El adaptador WG carece de acceso SQL.

Antes de usar una lectura WG para cotizar o calcular importes del checkout,
confirmar en PRUEBA:

1. ¿Cuál es el JSON exacto de `GET /dolar` y qué campo representa la misma
   cotización que NG usa para un precio MINORISTA en DOL? E1-2B no infiere esa
   cotización.
2. ¿Se pueden recuperar los SKU virtuales de envío por API con los mismos
   precios, listas y visibilidad que entran en la cotización NG actual?
3. ¿Qué campos o endpoints entregan marca y material con los valores propios
   y heredados usados para los descuentos de filamentos? Hasta confirmarlo,
   esa lectura específica permanece en NG.
4. ¿La versión de PRUEBA conserva el total fiscal al centavo en pedidos
   multilínea que distribuyen el redondeo, incluidos servicios, envío y
   bonificación completa? Las pruebas de esta fase simulan el contrato.
5. ¿Cómo distingue WG las cuotas del bloqueo por autenticación en un `429`
   sin `Retry-After`? Se conserva el detalle recibido y queda pendiente
   confirmar la distinción operativa con WG. El worker vigente espera al menos
   15 minutos cuando recibe 429 sin `Retry-After`.

La [migración de `erp_camino`](../migrations/20261207_add_erp_camino_to_pedido.sql)
sigue siendo un requisito previo a cualquier despliegue de la versión, aun con
WG desactivado. [Procedimiento y reglas de corte](./erp-e1-2a.md).

E1-2C agregó `POST .../cobro` y despacho interno controlado por
`WG_DESPACHO_ACTIVO=true` y `WG_PAUSA=false`. `WG_API_ACTIVA=false` no deshabilita
por sí sola ese despacho. `WG_LECTURAS_ACTIVAS` no tiene conexión funcional.
La configuración TLS productiva no se modifica en D0; identificación del
ambiente, `/yo` e históricos se preparan en [la herramienta aislada D0](erp-e1-2d-d0.md).
