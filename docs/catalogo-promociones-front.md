# Promociones de complementos para el frontend

`GET /stk-item/catalogo` y `GET /stk-item/catalogo/mayorista` agregan
`variantes[].promotions`. Se incluye en catalogos NG, WG y la proyeccion WG.
Se conserva la estructura existente de cada endpoint y todos los campos de precio.
No requiere migracion de base de datos ni cambios inmediatos del frontend.

Este campo describe las promociones automaticas de **complementos** (aluminio,
insertos, lapices y combo mate + bombilla). No enumera descuentos de filamentos,
cupones personalizados ni bonificaciones de envio. Un array vacio indica que no
hay promociones de complementos para esa variante.

## Ejemplo: inserto mate blanco

Fragmento de una variante con precio de lista de $10.000:

```json
{
  "id": "INS-MATE-BLAN",
  "precioVtaCotizadoMin": "10000.00",
  "promotionalPrice": null,
  "promotions": [
    {
      "id": "complement:INS-MATE-GENE",
      "kind": "QUANTITY",
      "paymentMethod": "transfer",
      "stackable": false,
      "selection": "BEST_TOTAL",
      "quantityUnit": "units",
      "quantityGroup": "INS-MATE-GENE",
      "tiers": [
        { "minimumQuantity": 10, "maximumQuantity": null, "percentage": 14.3 }
      ]
    },
    {
      "id": "combo:mate-bombilla",
      "kind": "COMBO",
      "paymentMethod": "transfer",
      "stackable": false,
      "selection": "BEST_TOTAL",
      "quantityUnit": "pairs",
      "quantityGroup": "combo:mate-bombilla",
      "tiers": [
        { "minimumQuantity": 1, "maximumQuantity": 9, "percentage": 11.7 },
        { "minimumQuantity": 10, "maximumQuantity": null, "percentage": 23.5 }
      ],
      "components": [
        { "role": "mate", "quantity": 1, "skus": ["INS-MATE-BLAN", "INS-MATE-NEGR"] },
        { "role": "bombilla", "quantity": 1, "skus": ["INS-BOMB-NEGR"] }
      ]
    }
  ]
}
```

## Interpretacion

| Campo | Significado |
| --- | --- |
| `id` | Identificador de promocion; permite deduplicar el combo entre variantes. |
| `kind` | `INDIVIDUAL`: fijo desde una unidad; `QUANTITY`: por cantidad; `COMBO`: componentes apareados. |
| `paymentMethod` | Las promociones actuales solo aplican por `transfer`. |
| `stackable` | `false`: los porcentajes no se suman entre si ni con un cupon. |
| `selection` | `BEST_TOTAL`: el servidor conserva la opcion con menor total; en empate conserva la compra individual. |
| `quantityUnit` | `units` para unidades de una presentacion, `pairs` para pares de componentes. |
| `quantityGroup` | Sumar cantidades de variantes con la misma clave, incluso en lineas repetidas. Las capacidades de vaso tienen claves distintas. En combos identifica el combo; sus pares se cuentan con `components`. |
| `tiers` | Limites inclusivos; `maximumQuantity: null` significa sin maximo. Fuera de los tramos no hay descuento de esa promocion. `percentage: 14.3` significa 14,3%, no 0,143. |
| `components` | Solo combos. Cada componente requiere `quantity` unidades de cualquiera de sus `skus`; los colores son alternativas. |

Los lapices publican un tramo `INDIVIDUAL` desde 1 unidad al 6,38% y mantienen
su `promotionalPrice`. Aluminio e insertos mantienen `promotionalPrice: null`:
su promocion individual comienza en 10 unidades. La bombilla publica solamente
el combo; Milkshake publica solamente su descuento por cantidad.

Se puede usar este contrato para textos como "14,3% desde 10 unidades" y
"Combo mate + bombilla: 11,7% de 1 a 9 pares" sin mantener tablas de SKU en el front.
La presencia de una promocion no confirma stock, precio valido ni habilitacion
de compra; se mantienen los indicadores existentes del catalogo.

Para importes finales, usar la cotizacion del carrito, que resuelve cupones,
sobrantes, IVA y redondeos. No combinar ni descartar lineas repetidas de la
cotizacion: pueden representar partes del mismo SKU con descuentos diferentes.
Las reglas publicadas se derivan de las mismas constantes del calculo actual.
