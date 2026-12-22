# Descuentos configurables en modo sombra

La migracion `20261215_create_discount_rules.sql` crea el modelo en
`we_tech_back` y publica la version 1 con las reglas que siguen hardcodeadas en
la aplicacion. El calculo actual continua siendo la unica autoridad: el motor
configurable solo compara y guarda `MATCH`, `DIFF` o `ERROR`.

## Administracion

- `GET/POST /admin/discount-rule-sets`
- `GET /admin/discount-rule-sets/:id`
- `POST /admin/discount-rule-sets/:id/clone`
- `POST/PATCH/DELETE /admin/discount-rule-sets/:id/rules[/:ruleId]`
- `POST /admin/discount-rule-sets/:id/publish`
- `GET /admin/discount-shadow-evaluations`

Los endpoints usan los permisos `read` y `write` existentes. Solo se modifican
conjuntos `DRAFT`; al publicar se archiva atomica y automaticamente la version
anterior. Para editar una configuracion publicada primero se la clona.

Cada regla admite porcentajes independientes `onlinePercentage` y
`transferPercentage`. Un valor `null` deshabilita ese medio. Los selectores usan
el grupo ERP en `category` y opcionalmente clausulas `anyOf` con `skus`,
`parentSkus`, `attributes` y `netWeightGrams`.

Tambien se admite `skuPrefixes` en cada clausula de `anyOf`. El prefijo es
literal, sensible a mayusculas y sin comodines ni normalizacion del SKU, igual
que la regla actual del lapiz. Un prefijo vacio no coincide con ningun SKU.

## Lapices 3D Hellbot

La migracion `20261216_add_hellbot_pen_shadow_discount.sql` agrega la regla
`INDIVIDUAL` para la categoria `COMPLEMENTOS PARA IMPRESION 3D` y el prefijo
`HB-LAPIZ3D-`: originalmente 6,38%, cambiado a 12% el 2026-12-21 y restaurado
a 6,38% por la migracion del 2026-12-22. Aplica por transferencia desde una
unidad, sin maximo ni descuento
online. Se conserva la comparacion con cupones para elegir el mayor descuento.

Primero desplegar el backend con soporte de `skuPrefixes` y despues ejecutar
la migracion en `we_tech_back` (requiere permisos para crear y eliminar la rutina
temporal de migracion). La migracion copia el conjunto publicado con sus reglas,
tramos y componentes, agrega la regla del lapiz, archiva la version anterior y
publica la nueva en una transaccion. Repetirla con la regla ya presente no crea
otra version. Los borradores y las evaluaciones historicas no se modifican.
El cambio de version tambien renueva la cache del evaluador sombra.

El selector y el tramo equivalentes para administrar la regla por API son:

```json
{
  "name": "Lapices 3D Hellbot - transferencia 6,38%",
  "kind": "INDIVIDUAL",
  "enabled": true,
  "selector": {
    "category": "COMPLEMENTOS PARA IMPRESION 3D",
    "anyOf": [{ "skuPrefixes": ["HB-LAPIZ3D-"] }]
  },
  "tiers": [{
    "minimumQuantity": 1,
    "maximumQuantity": null,
    "onlinePercentage": null,
    "transferPercentage": 6.38
  }]
}
```

Las evaluaciones sombra excluyen envio y datos personales. Un fallo del motor o
de sus tablas nunca modifica ni rechaza el pedido o la cotizacion WG.

## Complementos desde 2026-12-19

Ejecutar `migrations/20261219_update_complement_discounts.sql` al desplegar el
cambio de descuentos. Copia el conjunto publicado, elimina el tramo individual
1 a 9 de aluminio e insertos y actualiza sus porcentajes desde 10 unidades.
El combo mate y bombilla queda en 11,7% para 1 a 9 pares y 23,5% desde 10.
Conserva lapices, filamentos, componentes, borradores e historial.
La migracion exige las ocho reglas iniciales habilitadas con sus nombres y tipos;
si la configuracion fue personalizada, aborta para revisarla antes de publicar.
Repetirla con su version aun publicada no genera otra version.

## Lapices 3D Hellbot desde 2026-12-21

Ejecutar `migrations/20261221_update_hellbot_pen_discount.sql` despues de las
migraciones anteriores. La migracion copia el conjunto publicado, cambia a 12%
el unico tramo del lapiz y publica la copia sin modificar el historial.
