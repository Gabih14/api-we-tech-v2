# E1-2D / D0 — Contratos y preparación de WG PRUEBA

> Auditoría posterior: ver [hallazgos y comandos manuales](erp-e1-2d-d0-auditoria.md).
> El Word original indica que `/api/estado` no existe en 8443. Por eso los comandos
> del CLI de esta guía quedan bloqueados allí hasta confirmar/corregir el contrato.
> No saltar el control ni considerar la herramienta validada por sus 24 mocks.

Preparado el 09/12/2026 sobre `dev`, base `12c0864`. D0 autoriza únicamente
documentación y herramientas aisladas. No habilita D1 ni escrituras a WG.
No se cambian checkout, NG, NAVE, autenticación, stock ni crons.

## Estado y procedencia de la información

| Evidencia | Estado |
| --- | --- |
| Código local E1-2A/B/C | Inspeccionado. Checkout NG, activación WG rechazada, outbox interna ALTA/COBRO. |
| WG `20261207-1556`, históricos y 138 de 150 encontrados | Informado por Gabriel a partir de confirmación de WG. No reproducido por esta herramienta. |
| Migración `pedido.erp_camino` en producción | Aplicada según Gabriel; no consultada en D0. |
| Migración outbox y versión desplegada | Sin confirmar. Procedimiento de lectura más abajo. |
| Respuestas reales WG/NAVE | No obtenidas en esta preparación. No hay validación real de contratos. |
| Tests de la herramienta | Mocks locales; no constituyen pruebas contra WG. |

Las instrucciones de los parches y del documento original son referencias,
no autorización para aplicarlos ni ejecutar su código. Rige el procedimiento
actualizado por Gabriel: cierre de compras la noche del 31/12, sin pedidos
diferidos ni migración de históricos. Objetivo de evidencias: 15/12/2026;
corte previsto: 01/01/2027, condicionado a aceptación y autorización.

## Herramienta de lectura aislada

`scripts/wg-prueba/d0.mjs` usa sólo módulos de Node 20 o superior. No instala
dependencias, no importa la aplicación, no lee `.env`, no accede a MySQL,
no inicia workers, no escribe archivos y no implementa POST/PUT/PATCH/DELETE.
Usa variables `D0_...` distintas de la configuración productiva.

Comprobaciones **locales sin red**, ejecutables inmediatamente:

```powershell
node --test scripts/wg-prueba/d0.test.mjs
node scripts/wg-prueba/d0.mjs cancelacion-historica-plan
```

Comandos **CON ACCESO A WG PRUEBA**, no ejecutados en esta preparación:

```powershell
# Inyectar D0_WG_TOKEN desde Vaultwarden en la sesión privada; no pegarlo
# en comandos literales, historial, capturas, archivos de evidencia ni repositorio.
$env:D0_WG_URL = 'https://192.168.10.50:8443/'
$env:D0_WG_CA_CERT = 'C:\ruta-privada\ca-local.crt'
node scripts/wg-prueba/d0.mjs yo --wg-prueba
# Sólo un histórico de prueba autorizado, existente en la copia PRUEBA:
node scripts/wg-prueba/d0.mjs historico --wg-prueba test-historico-autorizado
# Un histórico copiado puede tener otro formato: sustituir el ID por el autorizado.
# Al terminar, quitar el token temporal de esta sesión:
Remove-Item Env:D0_WG_TOKEN -ErrorAction SilentlyContinue
```

Requisitos previos: acceso de red desde `192.168.10.100` según WG, CA privada
auténtica y certificado válido para la IP/nombre elegido, secreto del token
`tienda-prueba` con permisos catálogo/pedidos y origen tienda. El nombre del
token no es su valor secreto. No desactivar validación TLS ni usar tokens REAL.

La secuencia es cerrada: `GET /api/estado` **sin token**, exigir HTTP 200 y
`modo === "PRUEBA"`, luego `GET /api/servicio/yo`; sólo con HTTP 200 consultar
el histórico por GET. No sigue redirecciones ni reintenta; timeout absoluto
de 5 segundos por solicitud, máximo 1 MiB por respuesta y HTTPS obligatorio.
Un error produce salida genérica y código 1, sin URL, cuerpo ni excepción.

**Contrato de identificación provisional:** `/api/estado` está documentado,
pero el JSON exacto de PRUEBA y su vinculación con la instancia de servicio
deben confirmarse con WG. Si no devuelve el marcador exacto, la herramienta
se bloquea sin enviar el token; no se debe relajar el control para avanzar.
La afirmación del servidor por TLS permite filtrar lecturas, pero no acredita
por sí sola la base para una futura escritura. Antes de autorizarla se necesita
confirmación de WG del identificador de ambiente/base y que estado, token y
API de servicio corresponden a esa misma instancia. URL/puerto no bastan.

La salida HTTP registra fecha UTC, códigos y **forma de campos permitidos**:
no conserva IDs, nombres, CUIT, email, números de factura, importes, tokens ni
mensajes remotos. Los booleanos de origen/permisos sólo reconocen
`origen: "tienda"` y `permisos: ["catalogo", "pedidos"]`; otra forma del JSON
es contrato pendiente, no prueba de falta de permisos. No valida automáticamente
identidad, factura vigente o igualdad de importes: esa comprobación requiere
contraste privado del operador con WG y una constancia sanitizada. No imprimir
cuerpos crudos para resolver diferencias de esquema.

## Históricos y prueba 13 preparada, sin ejecutar

Resultado a confirmar: GET 200 con `caminoViejo: true`, estado, factura vigente,
saldo y, si corresponde, NC y `reemplazaA`. No se exige que todo histórico tenga
reemplazo o NC. GET 404 puede ser legítimo: usar vista local, nunca recrear.
La consulta no cambia `erp_camino=NG`. La herramienta actual productiva pierde
`caminoViejo`; esta herramienta aislada lo observa sin modificar el mapper.

`cancelacion-historica-plan` no hace llamadas. Preparación de la prueba futura:

1. Obtener autorización explícita para ese POST y para un histórico concreto
   dentro de PRUEBA. Un nombre `test-...` no prueba que los datos estén autorizados.
2. WG debe acreditar inequívocamente ambiente/base. Capturar constancia de ello
   antes del caso; abortar ante restauración/cambio de ambiente.
3. Consultar histórico y pedir a WG constancia anterior de factura, saldo,
   cobros, NC y reserva. La vista GET por sí sola no prueba ausencia de efectos.
4. Sólo entonces, mediante herramienta revisada y autorizada por separado,
   ejecutar `POST /api/servicio/pedidos/tienda/:externalId/cancelar`
   con `{ "motivo": "test D0 rechazo historico autorizado" }`.
5. Esperar HTTP 404 y `detalle.caminoViejo: true`. `pagoGuardado`, si aparece,
   se registra aparte; no transforma el caso en autorización de otro cobro.
6. WG verifica que no cambió ningún registro; contrastar también el GET posterior.
   Sin verificación de efectos, registrar sólo «rechazo observado», no prueba aprobada.

Los tests locales verifican únicamente el reconocimiento de ese rechazo con
fixtures. No hay ejecutor de cancelación ni opción de habilitar escrituras en D0.

## Contratos a contrastar antes de D1/D2/D3

| Operación | Base documental/código | Confirmación pendiente y efecto |
| --- | --- | --- |
| Ambiente y `/yo` | CA/TLS y token soportados en cliente; identificación sólo en herramienta D0 | JSON exacto de modo/base, versión WG, token, permisos y origen. Bloquea pruebas externas de escritura. |
| Histórico GET | WG informó `caminoViejo`; mapper actual exige `pedido.id`, `origen`, `externalId` | Fixtures sanitizados de 200/404, factura vigente, NC/reemplazo y combinación `caminoViejo`/`pagoGuardado`. D1 debe distinguir consulta de mutación. |
| Alta/reserva | `POST /pedidos`, `reservar:true`, pago pendiente; mapper actual en centavos | Atomicidad y prueba de reserva efectiva, vencimiento 15 min NAVE/20 min transferencia, fecha/zona horaria. Contradicción: antes filamento sin stock se aceptaba con aviso; ahora se exige rechazo para web. Bloquea D3. |
| Cobro | `POST .../cobro`, medio, tarjeta, importe y operación | WG acepta ausencia de fecha; identificador exacto de operación y comportamiento ante cobro de mostrador/concurrencia. NAVE debe confirmar JSON real verificado y `duration_time`. D3. |
| Pago antes del alta | `404 detalle.pagoGuardado`; worker consulta sin repetir cobro | Contrato de asociación posterior, histórico y pago tardío. Probar separado del orden normal ALTA→COBRO, sin quitar esa dependencia. D1/D3. |
| Liberar | Ruta documentada `POST .../liberar`, no implementada | Cuerpo exacto, repetición, vencimiento, cobro simultáneo y evidencia posterior ante timeout. D2. |
| Cancelar | `POST .../cancelar`, motivo; no implementada | Facturado pagado/no entregado, NC, entrega, repetición y carreras con cobro. Histórico: 404 sin mutación. D2. |
| Comprobante de transferencia | No implementado; carga no es acreditación | Contrato vigente de ruta/formato, límite exacto en bytes, repetición, vencido y cuándo se suspende reserva. D2/D3 y transferencia posterior. |
| Estado/factura | Campos remotos se conservan en respuesta outbox; no hay sincronización general | Estados, factura vigente, saldo, reservas, cobros ajenos y NC; qué es autoritativo y frecuencia/cupo de consulta. D2. |
| Envío/retiro | Mapper soporta transporte y costo adicional o SKU virtual | Paridad fiscal al centavo, SKU/listas/cotización e información de transporte. Retiro no exige entrega; datos fiscales/NAVE separados. D3 + frontend. |

No agregar rutas ni inferir estructuras de versiones viejas de los parches.
Lecturas generales WG (`WG_LECTURAS_ACTIVAS`) siguen sin conectar; E1-13 está
fuera de D0. No cambiar las reservas NG ni corregir aquí su recuperación.

## Dependencias y puerta de entrada a D1

- **WG/infraestructura:** confirmar JSON y ambiente; CA y acceso; token por bóveda;
  históricos autorizados (incluido un 404), entorno restaura a las 07:30 según lo
  informado. Cada campaña necesita IDs nuevos `test-...` para altas futuras,
  fecha/lote y evidencia de restauración; no reanudar una campaña anterior a ciegas.
- **Frontend:** mantenimiento, cierre de checkout, vencimientos del servidor,
  reloj, PDF, «Pago a verificar», reintento/carrito y consulta histórica. No inspeccionado
  ni modificado en D0; coordinar contrato HTTP con quien mantiene ese repositorio.
- **NAVE:** fixture verificado sanitizado para débito/crédito, ID/operación/importe
  ARS y contrato de duración. No usar valores del webhook como prueba de pago.
- **Operación/local:** hora exacta de cierre 31/12, permisos MySQL, responsables
  de pagos tardíos/históricos y autorización de rollback. Limpieza 08:05 y conteo
  09:00 son de WG/local; apertura aproximada 09:35 tras compra real autorizada.

D1 requiere autorización separada, contrato histórico/ambiente confirmado o
una política explícita de bloqueo ante datos desconocidos, inventario revisado
de escrituras ERP y criterio para conservar pagos verificados en `back` durante
mantenimiento. Decidir qué acciones manuales puramente locales se permiten;
no bloquear toda la base `back`. D2 necesita contratos de mutaciones y D3
garantía de reserva sin stock negativo. Acceso a PRUEBA no autoriza producción.

Inventario inicial de puntos para D1, sin cambiarlos en D0:

| Punto | Riesgo a cubrir |
| --- | --- |
| `pedido.service.ts` y `pedido-expiration.service.ts` | Altas, webhooks NG, recuperación, rechazo, aprobación por cobro y conciliación; bloquear escrituras ERP desde tareas y HTTP. |
| `erp/ng-erp.adapter.ts`, `stk-existencia`, `vta-comprobante`, `vta_cliente` | El adaptador no cubre todos los accesos directos. Clientes mezcla repositorios ERP con direcciones locales en back. |
| Controladores `stk-*`, `vta-*`, `cnt-*`, `sys_image`, `stk_familia` | Escrituras administrativas directas; conservar autenticación y rate limiting existentes, agregar política operativa aparte. |
| `colors`, `admin-taxonomia`, `espera` | Colores/taxonomía escriben ERP; espera persiste `dm_espera` en ERP. Revisar operaciones mixtas antes de bloquear una ruta entera. |
| `cupon`, `ecommerce-usuarios`, `delivery-config`, outbox | Datos propios de back: no prohibirlos por método HTTP. Identificar cualquier operación mixta. |

El inventario es punto de partida, no prueba de cobertura completa. El criterio
de D1 será ejecutar los casos con permisos ERP retirados en una copia y demostrar
que el backend evita las operaciones prohibidas con respuesta controlada, mientras
persisten eventos legítimos en back. Un guard sólo HTTP no cubre cron ni servicios.

## Verificación de migración y despliegue, sólo lectura

No ejecutada en D0. Un operador con permiso de auditoría conecta a `BACK_DB_NAME`
seleccionada explícitamente, sin pasar contraseñas en línea de comandos.
Ejecuta por secciones `scripts/wg-prueba/verificar-e1-2c.sql`. Si falta una tabla
o columna, omitir las consultas posteriores que la referencien y registrar
«ausente»; no crear ni corregir nada. Si faltan permisos de metadata, resultado
«sin verificar», no «migración ausente».

Comparar con las dos migraciones **de este repositorio**:

- `20261207_add_erp_camino_to_pedido.sql`: enum obligatorio NG/WG, default NG e
  índice `(erp_camino, estado)`.
- `20261207_create_erp_outbox.sql`: todas las columnas, PK autoincremental,
  unicidad de `clave` y `clave_pago`, índices de pendientes/lease/pedido/dependencia,
  InnoDB, tipos/nulabilidad/defaults y ascii_bin donde lo prescribe el SQL.
  Tabla presente no equivale a esquema correcto. `pedido.total` debe conservar centavos.

El SQL sólo muestra metadata y conteos agregados. No hay historial de migraciones
automáticas que demuestre cuándo se aplicó: registrar «esquema compatible» con
fecha y revisión, no inventar una fecha de aplicación. `synchronize` sigue false.

Para versión desplegada, no confiar en `git HEAD` de un checkout o en un tag
mutable de Docker. Sobre cada instancia que atiende tráfico:

1. Registrar identificador/digest de la imagen o artefacto **en ejecución**.
   Docker permite `docker inspect --format '{{.Image}}' <contenedor>` y
   `docker image inspect --format '{{json .RepoDigests}}' <imagen>`; no usar
   `docker inspect` sin formato porque expone variables y secretos.
2. Obtener de CI/registro la correspondencia inmutable digest→commit. Comparar
   con el commit aprobado y con `git rev-parse HEAD` local. En esta preparación
   el código productivo base es `12c0864`; D0 sólo agrega docs/herramientas.
3. Verificar todas las réplicas. Si no hay correspondencia inmutable, el resultado
   es **versión sin confirmar**. El Dockerfile actual no declara revisión OCI;
   incorporar identificación productiva es una tarea posterior, no D0.
4. Registrar privadamente sólo los flags ERP necesarios por instancia (sin
   volcar `.env` ni configuración completa): API activa rechazada en esta versión;
   despacho false mantiene inactiva la outbox; pausa no bloquea NG. No cambiarlos.

Un checksum de archivos compilados puede contrastarse con el artefacto del mismo
build, sin arrancar la aplicación; no comparar bundles reconstruidos como prueba
única de commit. No reiniciar, desplegar, ejecutar build dentro del contenedor,
levantar AppModule ni activar workers para identificar la versión.

## Evidencias y cierre de D0

Usar [el registro de 13 pruebas](erp-e1-2d-evidencias.md). Conservar por ejecución
fecha, commit/artefacto, versión y ambiente WG acreditados, caso autorizado,
resultado esperado/observado, origen REAL_HTTP o MOCK_LOCAL, responsable y
referencia privada a evidencias sanitizadas. No marcar PASS por tener HTTP 200.
Los comprobantes/IDs/importe exacto se contrastan en sesión privada; no se suben
al repositorio. Un acceso real que falle también cuenta como evidencia, nunca
como mock. Las escrituras siguen sin autorización aunque estén documentadas.
