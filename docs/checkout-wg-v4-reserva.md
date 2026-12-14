# V4: presupuesto → intento → reserva WG

Estado: preparado en código local. Sin rutas HTTP, sin registro en `AppModule`, sin
llamadas a WG y sin migraciones ejecutadas. `compraHabilitada` y `puedeCobrar` siguen
en `false`. El checkout NG no cambia.

## Flujo

`CheckoutWgReservaService.confirmar(propietario, clave, body)`:

1. Si el puerto a WG está deshabilitado, responde `COMPRA_WG_DESHABILITADA` sin crear nada.
2. Normaliza la solicitud. Un importe, precio o peso enviado por el navegador se rechaza.
3. Busca el replay por clave: vale aunque la cotización haya vencido o la API se reinicie.
4. Recotiza con `exigirVigente`. Responde 409 `COTIZACION_VENCIDA` o
   `COTIZACION_MODIFICADA`, con las diferencias y el presupuesto nuevo.
5. Persiste el presupuesto V3 completo y el cuerpo exacto del ALTA en `cotizacion`.
6. Reclama la reserva con lock de fila. Solo el ganador envía el ALTA, fuera de la
   transacción, y registra la respuesta.

`conciliar` consulta por `externalId` una reserva incierta. Nunca reenvía el ALTA.

## Garantías

- **Idempotencia:** misma clave y contenido devuelve el mismo intento; otro contenido, 409.
- **Una reserva por presupuesto:** `external_id` deriva de `cotizacionId` y es UNIQUE.
  Otra clave recibe `COTIZACION_YA_UTILIZADA`, con el intento si es del mismo titular.
- **Titularidad:** el propietario sale del contexto de tienda; un intento ajeno es 404.
- **Importe:** los renglones WG deben reproducir el total al centavo antes de persistir.
- **Pago:** `iniciarPreparacionPago` exige estado remoto `reservado` y `reservaVence`
  posterior al reloj de MySQL. `recibido`, sin vencimiento, vencida o histórica no alcanza.
- **Incertidumbre:** un timeout o una caída de back después del ALTA no habilita otra ALTA.

El puerto es `ReservaWgPort`. La única implementación de `src` es
`ReservaWgDeshabilitada`; la simulada está en `test/wg-cotizacion/reserva-wg-simulada.ts`.

No usa la tabla `erp_outbox`: el intento guarda el cuerpo y el estado del envío. La tabla
`checkout_wg_intento` no necesita columnas nuevas, pero ahora guarda datos personales
(documento, contacto y domicilio); falta definir su retención.

## Antes de una reserva en WG PRUEBA

1. Autorización explícita de una única ALTA, con SKU, cantidad y cliente de prueba.
2. Adaptador real sobre `WgApiClient`, limitado a WG PRUEBA. No está escrito.
3. Base descartable MySQL 8.0.46 con la migración existente, y una prueba de este flujo
   nuevo sobre ella: hoy solo corrió con una base en memoria.
4. Token de WG PRUEBA con permiso para crear pedidos y la base confirmada por `/yo`.
5. Confirmar con Federico: repetición del mismo `externalId`, zona horaria de
   `reservaVence`, qué significa un 404 al consultar después de un timeout, cómo liberar
   la reserva de prueba, código de `transporte` y largo máximo de la dirección.
6. Confirmar que WG calcula el mismo total, incluido el redondeo, y que acepta un SKU
   repetido en dos renglones. La respuesta actual no permite comparar el total.

Después, antes de exponerlo a clientes: rutas HTTP con `TiendaGuard`, pantalla React y
consumo del cupón, que hoy se valida pero no se descuenta.
