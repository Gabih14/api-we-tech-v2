# Cierre técnico de V3: cotización WG

Estado: implementado localmente, sin deploy. `compraHabilitada` y
`puedeCobrar` siguen en `false`. El contraste de pesos con la captura real está hecho.

## Reglas

- **Marca/Material:** `WgAtributosService` lee solo `stk_atributo_nodo` y
  `stk_atributo`. El valor propio prevalece sobre el del padre WG; dos valores
  distintos en un mismo nivel no se resuelven. Consulta solo cuando la cantidad de
  filamentos puede llegar a 5.
- **Descuento por transferencia:** suma las unidades de todos los filamentos
  elegibles de 1 kg del pedido, como la tienda actual. Sin Marca, Material o peso
  suficientes responde `DESCUENTO_NO_DETERMINABLE`; si falla la lectura, 503
  `ATRIBUTOS_NO_DISPONIBLES`.
- **Combo mate + bombilla:** por transferencia, 25 % de 1 a 9 pares y 35 % desde 10.
  Reemplaza al descuento individual o cupón, nunca se acumula y solo se aplica si
  baja el total. Los sobrantes van en otro renglón del mismo SKU.
- **Precio a WG:** `contratoWg.items.precio` incluye el IVA del producto, con hasta
  cuatro decimales. El renglón se calcula desde ese mismo precio y se redondea una
  vez a centavos, después del descuento.
- **SKU:** se comparan sin espacios en los extremos y se envían exactos a WG.
- **Peso neto:** un valor rotulado como neto o, solo en filamentos, un tramo completo
  de la descripción como `| 1kg |` (confirmado: material sin carrete ni embalaje).
  Packs, valores contradictorios y `1.000 g` son ambiguos.
- **Sin peso determinable:** no bloquea el envío. El renglón queda en
  `PESO_NO_DETERMINABLE`, aporta 0 kg y se cobra la tarifa normal, salvo que
  `pesoConocidoMiligramos` alcance 10 kg. `pesoTotalMiligramos` queda en null.

## Pruebas offline

Desde la raíz del backend. Nada de esto usa `.env`, MySQL, WG, NG ni Google.

```sh
# Contraste de pesos. DETALLE debe ser un archivo nuevo fuera de Git.
npx ts-node -T test/wg-cotizacion/contraste-peso.ts CAPTURA DETALLE
# Nest en 127.0.0.1:3399; sin CAPTURA usa datos sintéticos.
npx ts-node -T -r tsconfig-paths/register test/wg-cotizacion/servidor-offline.ts CAPTURA
# Cotiza cada SKU con el código real de React.
node test/wg-cotizacion/consumidor-react.mjs ../Web-WeTECH
```

Pantalla: en Web-WeTECH, `VITE_API_URL=http://localhost:3399 npx vite --port 5173` y
abrir `/validacion-wg/presupuesto`. La ruta solo existe en desarrollo.

## Pendiente

- Probar Marca/Material contra las tablas reales con un usuario de solo lectura.
- Confirmar con Federico el redondeo DOL half-up y el uso interno de la tarifa ENV.
- Combo mate + bombilla: confirmar en WG PRUEBA que acepta el mismo SKU en dos
  renglones con distinto `ajuste` (unidades en combo y sobrantes).
- Combo mate + bombilla: NG redondea a pesos enteros y V3 a centavos, por lo que el
  total, y en casos límite el reparto elegido, pueden diferir. Sin cambios por ahora.
