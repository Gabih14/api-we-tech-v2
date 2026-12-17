# V4: ensayo MySQL y reserva única en WG PRUEBA

Estado: preparado, **sin ejecutar**. Ninguna de estas fases corrió contra MySQL ni WG.
La compra WG sigue deshabilitada: el módulo no está en `AppModule`, no hay rutas y
el puerto por defecto rechaza todo. No se crean enlaces Nave ni pagos.

Artefacto: el mismo procedimiento de la sección 1 de
[ensayo MySQL](checkout-wg-etapa-1-mysql-prueba.md), con un directorio `.tmp` nuevo. La
imagen ahora incluye también `scripts/checkout-wg-prueba/reserva-unica.cjs`.

## 1. Flujo V3 → V4 contra MySQL 8.0.46

Usa la base `we_tech_checkout_test`, la cuenta `checkout_test` y `checkout.json` del
ensayo anterior: no hace falta otra migración ni otro permiso. El verificador vuelve
a comprobar UUID, hostname, versión y permisos antes de escribir.

Fases nuevas, en procesos distintos y con un directorio `evidence` **nuevo**:

```sh
docker run ...mismos argumentos del ensayo... wetech-checkout-verifier:local v4-exercise
docker run ...mismos argumentos del ensayo... wetech-checkout-verifier:local v4-restart
```

`v4-exercise` cotiza con el servicio V3 real (catálogo, ruta, tarifa, cupón y WG
ficticios) y comprueba con dos conexiones:

- diez confirmaciones simultáneas con la misma clave: un intento y un ALTA;
- `total_centavos` DECIMAL y el ALTA guardado en JSON, idénticos a lo enviado;
- el mismo presupuesto con otra clave: lo frena el UNIQUE de `external_id`;
- titularidad, presupuesto modificado sin escritura y `recibido` sin pago;
- deja un intento incierto por timeout y otro con el proceso caído durante el envío.

`v4-restart` espera los leases con el reloj de MySQL (hasta 45 s) y comprueba replay
entre procesos y recuperación de ambos intentos solo por consulta, sin otro ALTA.
Esperado: `OK v4-exercise: ...` y `OK v4-restart: ...`, exit 0. Escribe 4 filas `test-`:
el presupuesto modificado se rechaza antes de persistir y, por lo tanto, no crea una quinta fila.

## 2. Reserva única en WG PRUEBA

Alcance: retiro en el local, sin cupón, precios en PES, hasta 3 SKU y 5 unidades.
Así no intervienen Google, tarifas de envío, `bas_moneda` ni atributos NG. El catálogo
se lee de WG PRUEBA; los importes salen del código V3 real.

Archivos privados, fuera de Git y en modo 0600: el token y la CA de PRUEBA ya usados en
la lectura del catálogo, y `pedido.json`:

```json
{
  "solicitud": {
    "version": 1,
    "productos": [{ "sku": "SKU-AUTORIZADO", "cantidad": 1 }],
    "medio": "transfer",
    "factura": "B",
    "documento": { "tipo": "DNI", "numero": "DOCUMENTO-DE-PRUEBA" },
    "entrega": { "modo": "pickup" }
  },
  "cliente": { "razonSocial": "NOMBRE DE PRUEBA", "condicionIva": "CF" }
}
```

El origen está fijo en `https://192.168.10.50:8443`. Cada fase verifica primero que `/yo`
devuelva `tienda-prueba`, origen `tienda` y permiso `pedidos`. Ejecutar desde Alpine con
salida a ese origen, como la lectura del catálogo, y un directorio de evidencia nuevo:

```sh
docker run --rm --pull=never --network=bridge --read-only --tmpfs /tmp \
  --cap-drop=ALL --security-opt=no-new-privileges --entrypoint node \
  --mount "type=bind,src=$CA_FILE,dst=/run/private/ca-local.crt,readonly" \
  --mount "type=bind,src=$TOKEN_FILE,dst=/run/private/wg-token.txt,readonly" \
  --mount "type=bind,src=$PEDIDO_FILE,dst=/run/private/pedido.json,readonly" \
  --mount "type=bind,src=$EVIDENCE,dst=/evidence" \
  wetech-checkout-verifier:local scripts/checkout-wg-prueba/reserva-unica.cjs FASE
```

1. **`preparar`**: solo GET de `/yo` y del catálogo MINORISTA. Imprime y guarda en
   `plan.json` el resumen verificado (SKU, cantidad, precio sin IVA, alícuota, precio
   final, descuento, subtotal, envío, total, medio, factura, cliente y `externalId`)
   y su `huella`. El `externalId` forma parte de la huella y queda persistido antes
   de autorizar.
2. Federico revisa el resumen y autoriza **esa huella**.
3. **`ejecutar HUELLA`**: crea `ejecucion.lock`, de modo que solo se puede ejecutar una
   vez por directorio. Recotiza y reutiliza estrictamente el `externalId` de `plan.json`;
   si el identificador o cualquier dato comercial cambió, la huella no coincide y no
   envía nada. Antes del POST, consulta que el mismo `externalId` no exista y lo guarda
   en `pendiente.json`. Envía un único ALTA y registra el resultado en `resultado.json`.
4. **`consultar`**: GET del `externalId` guardado. Es la recuperación ante un timeout o
   una caída; nunca reenvía.

Interpretación: solo `RESERVADO` con `reserva.venceEn` futuro es una reserva confirmada.
`RESERVA_INCIERTA` se resuelve con `consultar`; `REVISION` o `RESERVA_RECHAZADA` se
detienen para revisarlos. La reserva de prueba queda en WG hasta que venza (20 minutos por
transferencia) o se libere por el procedimiento que indique WG; esta herramienta no
libera ni cancela.

El intento vive en memoria durante `ejecutar`: la recuperación depende del `externalId`
de `pendiente.json`, no de `checkout_wg_intento`.
