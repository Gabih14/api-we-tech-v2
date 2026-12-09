# E1-2D — Registro de las 13 pruebas de Federico

Estado inicial D0, 09/12/2026, código base `12c0864`. No hay resultados WG reales.
Los tests `scripts/wg-prueba/d0.test.mjs` son MOCK_LOCAL y no aprueban estas pruebas.
Las filas siguientes son preparación, no evidencia de ejecución.

Validación local efectuada el 09/12/2026 sobre el árbol de trabajo D0:
`node --test scripts/wg-prueba/d0.test.mjs`: **24 aprobadas, 0 fallidas**,
origen MOCK_LOCAL, transporte HTTPS interceptado antes de abrir sockets.
`cancelacion-historica-plan`: plan generado, sin llamadas HTTP.
`git diff --check`: correcto. No se ejecutó SQL ni se accedió a WG/MySQL.

| N.º | Caso y aceptación | Preparación / bloqueo | Resultado real |
| --- | --- | --- | --- |
| 1 | `/yo`: token tienda-prueba, catálogo/pedidos, origen tienda | GET preparado; requiere CA/red/token e identidad PRUEBA | NO_EJECUTADA |
| 2 | NAVE débito/crédito, reserva 15 min, factura al centavo | D3 + frontend/NAVE/WG | NO_EJECUTADA |
| 3 | Aviso duplicado, un cobro incluso con caída/concurrencia | Mocks existentes en outbox; falta campaña real D3 | NO_EJECUTADA |
| 4 | Transferencia 20 min, PDF ≤1,5 MB, reloj detenido, acreditación | Contrato PDF + frontend + sincronización | NO_EJECUTADA |
| 5 | Pago antes del alta queda guardado y luego asociado | Caso de contrato separado; no cambiar orden normal de outbox | NO_EJECUTADA |
| 6 | Liberar impago, NC pagado, vencimiento/carrito y cobro local | D2/D3, WG/local y frontend | NO_EJECUTADA |
| 7 | Sin stock rechaza antes de abrir pago | WG debe resolver contradicción filamentos; reserva atómica | NO_EJECUTADA |
| 8 | Factura con envío/transporte; retiro sin entrega | Mapper parcial; D3 + frontend + WG | NO_EJECUTADA |
| 9 | ERP MySQL sólo lectura, back escribible; errores controlados | D1 + credenciales restringidas aisladas + inventario rutas | NO_EJECUTADA |
| 10 | WG caído: no cobrar, persistir, recuperar sin duplicar | Outbox parcial; checkout D3 | NO_EJECUTADA |
| 11 | WG apagado conserva NG | Regresión aislada, no pruebas automáticas sobre producción | NO_EJECUTADA |
| 12 | Histórico GET 200 caminoViejo, factura vigente/saldo; caso 404 sin recreación | GET preparado; fixture histórico autorizado en PRUEBA | NO_EJECUTADA |
| 13 | Cancelar histórico: 404 caminoViejo y ningún cambio | Plan offline; POST NO AUTORIZADO, requiere contraste con WG | NO_EJECUTADA |

## Plantilla por ejecución (copiar sin datos personales)

- Prueba y variante:
- Fecha/hora UTC y responsable:
- Origen: REAL_HTTP / MOCK_LOCAL / REVISION_CODIGO (elegir uno):
- Commit tienda / digest en ejecución / versión WG:
- Identificación inequívoca PRUEBA (referencia privada, nunca secreto):
- Autorización de caso/datos y, si corresponde, escritura:
- Lote de prueba y restauración diaria considerada:
- Precondiciones y respuesta esperada:
- HTTP y forma observada sanitizada (salida D0 si aplica):
- Verificación privada de identidad, factura vigente e importes:
- Para mutaciones: contraste anterior/posterior por WG:
- Resultado: PASS / FAIL / BLOQUEADA / NO_EJECUTADA:
- Diferencia de contrato / bloqueo / siguiente responsable:

Para prueba 12 el 404 es una variante válida, pero no reemplaza el caso positivo
200. Para prueba 13 un 404 sin `detalle.caminoViejo:true` no cumple el contrato;
un rechazo correcto sin comprobación de efectos tampoco prueba ausencia de cambios.
