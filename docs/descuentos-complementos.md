# Complementos: descuentos por transferencia

El servidor calcula los descuentos de `COMPLEMENTOS PARA IMPRESION 3D` al crear
el pedido. En pagos `online` no se aplican estas promociones automaticas.

Las presentaciones de la tabla no tienen descuento de 1 a 9 unidades. Desde 10
unidades de la misma presentacion, incluyendo colores y lineas repetidas, se aplica:

| Presentacion                  | Descuento |
| ----------------------------- | --------: |
| Vaso aluminio 500 ml          |    7,40% |
| Vaso aluminio 600 ml          |    9,10% |
| Vaso aluminio 1 litro         |    5,40% |
| Mate aluminio 140 ml          |    9,10% |
| Inserto mate (blanco + negro) |    14,30% |
| Inserto taza                  |    12,50% |
| Inserto Milkshake             |    20,00% |

Los lapices 3D Hellbot con SKU que empieza por `HB-LAPIZ3D-` tienen **6,38%**
por transferencia desde una unidad, para todos los colores y sin tramos por
cantidad. No requieren atributos, padre ni familia para identificar el descuento.
Con precio de $28.408, el precio promocional publicado es $26.595,57.

Las capacidades de vaso se cuentan por separado. Los demas complementos no tienen
descuento automatico y conservan su precio original. El mapeo de SKU/padres esta en
`src/pricing/discounts.ts`.

## Combo automatico

Un par de `INS-MATE-BLAN` o `INS-MATE-NEGR` + `INS-BOMB-NEGR` tiene 11,7% para
1 a 9 pares y 23,5% desde 10 pares. Se comparan los importes con la compra individual,
incluyendo el cupon aplicable, y se conserva el menor total. En empate no se activa
el combo. Los porcentajes no se acumulan. Milkshake no forma este combo.

Los sobrantes usan su descuento individual, contando todas las unidades compradas
para alcanzar el umbral de la presentacion. El combo descuenta ambos componentes;
no existe un SKU de combo ni stock independiente.

## Contrato y despliegue

`POST /pedido` mantiene su entrada: SKU normales en `productos[].nombre` y cantidades.
Precios e importes son opcionales; si se envian, se validan contra el calculo del
servidor. Los importes de una linea original se validan agregando sus partes de
combo y sobrantes. Se mantienen las convenciones de factura, IVA y redondeo existentes.

Las respuestas y los comprobantes pueden contener varias lineas con el mismo SKU,
con cantidades y porcentajes diferentes. Los consumidores deben conservarlas;
el stock se reserva y restituye por las cantidades reales de cada componente.

El catalogo publica `promotionalPrice` y SEO publica `precioPromocional` con el
6,38% por transferencia en los lapices 3D Hellbot. En aluminio, insertos y demas
complementos esos campos son `null`: los tramos y combos dependen del carrito.

El catalogo tambien publica `variantes[].promotions` con los tramos, el medio de
pago, la agrupacion de cantidades y los componentes del combo, sin cambiar los
campos actuales. Ver [contrato para el frontend](catalogo-promociones-front.md).

El catalogo exclusivo de WG tambien calcula `variantes[].promotionalPrice` con
las mismas reglas, sobre el precio MINORISTA en moneda local y con dos decimales.
El frontend puede mostrar ese valor como precio por transferencia, sin replicar
la regla por SKU. Sin precio minorista local positivo, la promocion es `null`.

Actualizar el calculo del frontend junto con la API: un carrito que envie importes
calculados con las reglas anteriores puede recibir `ERR_ORDER_TOTAL_MISMATCH`.
Para alinear el motor sombra, ejecutar primero
`migrations/20261219_update_complement_discounts.sql` y luego
`migrations/20261221_update_hellbot_pen_discount.sql`.
No hay nuevas dependencias. Los pedidos ya guardados no se recalculan.
