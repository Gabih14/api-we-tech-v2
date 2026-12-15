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

Las evaluaciones sombra excluyen envio y datos personales. Un fallo del motor o
de sus tablas nunca modifica ni rechaza el pedido o la cotizacion WG.
