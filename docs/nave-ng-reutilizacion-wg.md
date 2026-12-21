# Nave existente en NG: reutilización para WG

19/12/2026. Inspección focalizada del código local, sin leer valores de .env, consultar pagos ni modificar NG. Este informe precede al adaptador de lectura aislado basado en esta implementación. Los hechos de código no certifican por sí solos el contrato oficial B2B ni una respuesta real de sandbox.

## Implementación actual comprobada

| Pieza | Archivo y línea | Comportamiento |
|---|---|---|
| Entrada checkout | src/pedido/pedido.controller.ts:47 | POST /pedido, TiendaGuard; devuelve pedido y naveUrl |
| Preparación NG | src/pedido/pedido.service.ts:646 | Después de guardar pedido/reserva NG llama generarIntencionDePago; no reutilizar esta orquestación para WG |
| Creación de intención | src/pedido/pedido.service.ts:744 | POST a NAVE_PAYMENT_URL; Bearer obtenido en backend |
| Autenticación | src/pedido/pedido.service.ts:902 | POST NAVE_AUTH_URL con client_id, client_secret, audience; exige respuesta satisfactoria y access_token |
| Recepción de notificación | src/pedido/pedido.controller.ts:66 | POST /pedido/nave-webhook público, limitado en frecuencia, procesamiento síncrono, 200 solo al terminar |
| Verificación servidor-servidor | src/pedido/pedido.service.ts:966,1013 | Extrae payment_check_url, valida HTTPS/host, obtiene Bearer propio y hace GET para conocer el estado |
| Validación URL | src/pedido/pedido.service.ts:1314 | Allowlist NAVE_PAYMENT_CHECK_ALLOWED_HOSTS; default api.ranty.io y api-sandbox.ranty.io |
| Verificación durante corte | src/pedido/pedido.service.ts:1284 | GET con redirect:error y timeout 5 s; valida esquema/estado; pago aprobado se conserva para revisión |
| Estado estricto reutilizable | src/pedido/nave-payment-verification.ts:12 | estadoVerificadoNave reconoce PENDING, APPROVED, REJECTED, CANCELLED, REFUNDED y rechaza errores/esquema desconocido |
| Medio reutilizable | src/pedido/nave-payment.mapper.ts:7 | mapNavePaymentToCobroInput interpreta card_payment CREDIT/DEBIT; reglas NG separadas para transfer_payment |
| Evidencia WG anterior | src/pedido/nave-payment-wg.mapper.ts:11 | Extrae id/payment_code, authorization operation, amount y moneda; no es el ledger V5 |
| Token privado Nave | src/common/guards/api-token.guard.ts:50 | Existe AuthType nave/NAVE_WEBHOOK_TOKEN, pero el webhook real tiene AuthType public y no lo exige |
| Simulador HTTP anterior | src/development-routes/nave-webhook-test.controller.ts:14 | /pedido/nave-webhook/test reutiliza el mismo servicio; solo development/staging. No usarlo para WG ni llamarlo en producción |

Datos de creación reconocidos por el código: external_payment_id, seller.pos_id, transactions[].amount.{currency,value}, products[].unit_price, buyer y additional_info.callback_url. Genera importes con number/toFixed y duration_time=3000. Devuelve redirect_to o checkout_url. No se deduce la unidad de duration_time ni una garantía de reserva de 15 minutos de ese literal.

CALLBACK_URL es la base configurada para callback_url?order_id=external_id. No se leyeron sus valores ni se comprobó el registro de la URL de notificaciones en Nave. El body visible no incluye webhook_url: confirmar cómo se configura un receptor sandbox separado, no reemplazar el receptor NG.

React: Web-WeTECH/src/components/checkout/Checkout.tsx:668 recibe naveUrl y :722 ejecuta window.location.assign. Web-WeTECH/src/pages/PaymentCallback.tsx:77 toma el identificador del retorno y :380/:408/:430 consulta GET /pedido/:externalId; el estado de la URL no acredita dinero. El endpoint utiliza titularidad de TiendaGuard. No se modificó React.

## Qué verifica realmente cada notificación

El cuerpo recibido no decide APPROVED: NG consulta Nave mediante GET autenticado. Sin embargo, no hay verificación de firma/HMAC, timestamp o mTLS del emisor visible en la ruta pública. NAVE_WEBHOOK_TOKEN no está aplicado a ella. No debemos inventar una firma ni afirmar que ese mecanismo ya existe.

NG busca el pedido por external_payment_id recibido, descarta transferencias, evita reprocesar algunos estados finales y consulta payment.status.name. El flujo normal NG tiene fallback PENDING y un tratamiento HTTP distinto del caso WG/corte. No se observa en esa rama una comparación universal de importe, moneda y comercio contra el pedido. El mapper de tarjeta valida medio/estado, no la integridad financiera completa.

La rama existente erp_camino=WG del mismo webhook usa la outbox anterior; **no pasa por el ledger V5 nuevo**. No conectar el checkout WG nuevo a ese webhook. Tampoco llamar procesarNotificacionDeNave desde el adaptador WG: puede confirmar stock, crear comprobante/cobro NG o procesar la bandeja WG anterior.

## Reutilización concreta y adaptación mínima

| Reutilizar | Adaptar para WG | No reutilizar como garantía |
|---|---|---|
| Protocolo POST de autenticación y Bearer backend | Cliente aislado con transporte inyectado, timeout, errores sanitizados y destinos autorizados de sandbox | Credenciales/valores productivos ni toda la instancia PedidoService |
| GET servidor-servidor conocido | Consultar únicamente una URL vinculada y persistida por backend; no seguir redirects ni aceptar una URL arbitraria del callback | Que el host esté permitido no demuestra titularidad de la operación |
| estadoVerificadoNave | Importarlo directamente en el lector nuevo, sin cambiarlo | Fallback silencioso a PENDING |
| mapNavePaymentToCobroInput | Reutilizar clasificación CREDIT/DEBIT cuando el medio confirmado es card_payment | Su equivalencia NG transfer_payment→DEBITO NAVE como contrato WG |
| Campos de evidencia ya extraídos por NG | Leerlos selectivamente y conservar sus tipos; importe decimal string→BigInt/string | Number/toFixed ni el conversor numérico legado como camino de dinero exacto WG |
| external_payment_id, id, payment_code y auth_data.operation_id reconocidos | Correlacionar con intento, preparación y pedido local; acordar cuál identifica el cobro/captura | Que todos esos IDs sean equivalentes, globales o inmutables sin contrato |
| Pago verificado por proveedor | Ingreso durable V5 antes del ACK, idempotencia y revisión de diferencias | Cambio NG de estado/stock/comprobante, ni callback del navegador |

El lector nuevo puede reutilizar funciones puras existentes sin cambiar el webhook NG. La lógica HTTP repetida se prepara en un cliente compartible para la integración WG; migrar NG a él sería otro cambio autorizado, no parte de esta tarea. El transporte instalado por defecto permanece deshabilitado y solo se inyectan mocks en pruebas.

## Variables reconocidas, sin valores

NAVE_AUTH_URL, CLIENT_ID, CLIENT_SECRET, NAVE_AUDIENCE, NAVE_POS_ID, NAVE_PAYMENT_URL, CALLBACK_URL, NAVE_PAYMENT_CHECK_ALLOWED_HOSTS. RATE_LIMIT_NAVE_WEBHOOK y RATE_LIMIT_TTL_MS controlan frecuencia. NAVE_WEBHOOK_TOKEN existe como opción de guard, pero no autentica la ruta pública actual. Los nuevos componentes aislados no leen el .env productivo ni usan esos secretos automáticamente.

## Confirmaciones oficiales necesarias

1. URLs exactas y permisos sandbox para autenticación, creación y consulta, duración/unidad y caducidad de token/intención. El flujo existente prueba el formato usado por NG, no el alta sandbox nueva.
2. Cómo obtener y volver a consultar una intención/pago por ID estable después de timeout, sin reenviar el POST. El código actual recibe payment_check_url; no implementa descubrimiento documentado de esa URL a partir de external_payment_id.
3. Cuál es la identidad financiera: payment.id, payment_code, autorización, transacción o captura; alcance por comercio/POS, pagos parciales, múltiples intentos, anulaciones y reversos.
4. Formato/tipo exacto de amount.value y moneda; si puede ser numérico, exigir una estrategia de lectura sin pérdida de precisión antes de aceptar ese formato en WG.
5. Prueba de comercio/POS y vínculo con la preparación en la respuesta GET. El código NG no confirma campos de respuesta merchant_id, seller.pos_id o payment_request_id: **no se inventan**.
6. Autenticación del emisor del webhook, registro de una URL sandbox separada, firma si existe, replay/orden, estados, reintentos, timeout y significado del ACK. La autenticación OAuth del GET no prueba por sí sola quién llamó al webhook.
7. Semántica de APPROVED frente a autorización/captura/acreditación y transiciones posteriores. No sumar, devolver o aprobar pedidos automáticamente por una notificación tardía.

Fuentes públicas consultadas: [Nave — integraciones](https://navenegocios.ar/home/integraciones) y [sitio Nave](https://navenegocios.ar/home), sin especificación B2B accesible en su contenido obtenido. La [ficha del plugin Nave](https://wordpress.org/plugins/nave-for-woocommerce/) describe sandbox y credenciales pero no reemplaza ese contrato. No se usaron documentos de Payway ni de NavePay Brasil como especificación de esta integración.

Conclusión: hay consulta servidor-servidor y normalizadores reutilizables; no corresponde comenzar desde cero. La autenticidad del webhook, descubrimiento/reconciliación por ID y prueba de comercio/POS siguen bloqueando un adaptador real. Se puede completar ahora el cliente de consulta por transporte simulado y el lector exacto basado en los helpers actuales, preservando NG y conectando V5 únicamente a resultados verificados por la interfaz de confianza.
