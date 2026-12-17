# Cotizacion de delivery

> Esta guía describe el comportamiento NG existente. Para el checkout WG, ver la
> [auditoría y propuesta Full Stack del 13/12/2026](checkout-wg-direcciones-envios-contrato-y-plan.md).
> Sus contratos y validaciones están propuestos, no implementados. No ejecutar los SQL históricos
> mencionados aquí como parte de esa planificación; la transición debe conservar el checkout NG.

La cotizacion se obtiene con:

```http
GET /stk-item/costo/35?provincia=Mendoza&departamento=Capital
```

El backend consulta en una sola operacion todos los items con formato
`ENV-<n>K-GM-DELIVERY` y elige el menor kilometraje que cubra la distancia. Si
ninguno alcanza, consulta los registros activos de `delivery_config` cuyo
`kms` cubra la distancia.

Cada configuracion acepta varios departamentos mediante `departamentos`:

```json
{
  "provincia": "Mendoza",
  "departamentos": ["Capital", "Godoy Cruz", "Guaymallen"],
  "kms": 50,
  "item": "ENV-MENDOZA"
}
```

Durante la transicion tambien se acepta `departamento` como entrada singular.

La prioridad geografica es:

1. Provincia y departamento.
2. Solo departamento.
3. Solo provincia.
4. Sin provincia ni departamento (configuracion global).

Entre configuraciones con igual prioridad se elige primero el menor `kms` que
cubra la distancia y luego el menor `id`. Una configuracion con `kms` en
`NULL` no tiene limite de kilometros: se considera aplicable a cualquier
distancia, pero queda despues de las configuraciones con un limite numerico
dentro de la misma prioridad geografica.

## Validacion del pedido

Los pedidos `shipping` nuevos deben incluir `distancia_envio` para que el
backend vuelva a resolver y validar el item cotizado. Tambien pueden enviar
`provincia_envio` y `departamento_envio`; cuando se omiten se usan `region` y
`city` de `billing_address`.

Durante la transicion, los pedidos antiguos que no incluyen
`distancia_envio` conservan el comportamiento anterior.

## Cambio de esquema

Antes de desplegar esta version se debe ejecutar una vez:

```text
sql/20260825_delivery_routing.sql
```

El script agrega el estado `activo` de las configuraciones y los campos del
pedido que registran la distancia, la zona y el `delivery_config` utilizado.

## Notificaciones

Desde 10 kg de productos, el envio se bonifica al 100%. El adicional de $1000
al precio unitario registrado solo se aplica a productos
`ENV-<n>K-GM-DELIVERY` cuando no se usa `delivery_config`. Con una
configuracion de delivery se conserva el precio original y no se incluye el
aviso del adicional en la notificacion. El importe final del envio para el
cliente sigue siendo $0.

Los pedidos cotizados con productos `ENV-<n>K-GM-DELIVERY` se notifican al
chat configurado en `DELIVERY_TELEGRAM_CHAT_ID`. Cuando el pedido tiene un
`delivery_config_id`, se notifica al chat configurado en
`DELIVERY_GENERAL_TELEGRAM_CHAT_ID`. Si el registro de `delivery_config` tiene
un `telegram_chat_id`, ese chat tiene prioridad sobre el chat general.

Los campos `telefono` y `api_key` de `delivery_config` son opcionales y pueden
quedar en `NULL`. Para actualizar una base que conserva ambas columnas como
obligatorias, ejecutar una vez
`sql/20260825_delivery_config_optional_credentials.sql`.
