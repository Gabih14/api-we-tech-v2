# Auditoría precommit NG → WG

Fecha: **13/12/2026**. Revisión local, sin operaciones externas.

**Conclusión:** no hacer un commit único de todo el árbol ni comenzar otra implementación Full Stack
encima de esta acumulación. Hay contratos internos versionables y trabajo preparatorio valioso, pero
también lint pendiente, una herramienta incompatible con el HEAD futuro, integraciones nativas sin
ejecutar y seguridad heredada todavía abierta. Primero aprobar separación, correcciones y registro
de pendientes. Versionar código preparatorio **no** equivale a autorizar despliegue o activación.

En esta auditoría sólo se crea este informe. No se modificó código, configuración, migración o documento
previo; no se ejecutaron add/commit/push, reset/clean/checkout, conexiones productivas, migraciones,
pagos ni activación WG. No se instalaron dependencias. Las compilaciones se hicieron en memoria;
los tests sólo usan mocks, loopback y fixtures temporales de prueba. No se inició Nest ni MySQL.

## 1. Estado Git verificado

| Repositorio      | Rama      | HEAD completo                              | Staged | Unstaged tracked | Untracked iniciales |
| ---------------- | --------- | ------------------------------------------ | ------ | ---------------- | ------------------- |
| `api-we-tech-v2` | `dev`     | `3f4d04496500d7d6d577600f44c4fce1573053eb` | 0      | 10 modificados   | 56                  |
| `Web-WeTECH`     | `mainDev` | `b8e0122229a9fa91de708471dd1684de0fa8cf02` | 0      | 0                | 0                   |

Backend: HEAD es `fix(security): bloquear consulta publica de historicos ERP`.
Frontend: HEAD es `fix(checkout): cotizar La Consulta con el departamento San Carlos`.
No hay eliminaciones ni renombres detectados. Ningún cambio está preparado en el índice.
El diff tracked del backend suma **206 inserciones y 7 eliminaciones**; no incluye nuevos archivos.
Son **66 pendientes iniciales**. Este informe agrega el archivo 67: al entregarlo serán 10 modificados
y 57 untracked si no intervino el usuario. El frontend permanece limpio; sus problemas actuales
están en HEAD/configuración local, **no** en cambios sin commit.

Se revisaron `git status --short --untracked-files=all`, diff contra HEAD, diff cached, name-status,
numstat, contenido de archivos nuevos y reglas de ignore. No se consultaron remotos ni su visibilidad.
No se imprimieron URLs remotas que pudieran incluir credenciales. No se detectaron hooks activos
en la ruta hooks estándar ni core.hooksPath configurado en la inspección local.
La rama local y sus tests no certifican qué versión corre en producción.

## 2. Inventario completo y clasificación

Leyenda Git: **M** tracked modificado, **?** untracked. C1–C8 identifican grupos de commit propuestos.
Cada archivo aparece una vez; hay dependencias cruzadas que se describen después.

### C1 — Contratos WG D2.1 (5 archivos)

Estado: **terminados como contratos/mapeadores internos con mocks**; pendientes contratos reales WG.
Sin endpoints, HTTP nuevo, workers o modificaciones NG. Puede ser el primer commit independiente
tras autorización. No requiere aplicar SQL ni cambiar React.

| Git | Archivo                           | Categoría y finalidad                                                                      |
| --- | --------------------------------- | ------------------------------------------------------------------------------------------ |
| M   | `src/erp/wg/wg-contracts.ts`      | Integración WG: reexporta tipos D2.1                                                       |
| ?   | `src/erp/wg/wg-d2-contracts.ts`   | Integración WG: estados/datos válidos, ausentes, nulos, inválidos y no confirmados         |
| ?   | `src/erp/wg/wg-d2.mapper.ts`      | Integración WG: pedido, factura vigente, reemplazos, saldo, NC, devolución y clasificación |
| ?   | `src/erp/wg/wg-d2.mapper.spec.ts` | Tests: respuestas simuladas, precisión, históricos, cobros parciales/documentos            |
| ?   | `docs/erp-e1-2d2-1-contratos.md`  | Documentación: alcance y dudas contractuales                                               |

### C2 — Catálogo WG aislado y bloqueo de compras (13 archivos)

Estado: **implementado localmente para ensayo**, no validado de extremo a extremo contra catálogo
real y React. Afecta rutas de catálogo existentes y configuración de arranque; no es sólo documentación.
Con lecturas apagadas delega NG; con lecturas encendidas exige APP_ENV=test, ERP readonly, despacho apagado
y moneda explícita, y bloquea compras. El catálogo todavía necesita metadatos NG.

| Git | Archivo                                 | Categoría y finalidad                                                     |
| --- | --------------------------------------- | ------------------------------------------------------------------------- |
| M   | `src/erp/erp-write-policy.ts`           | Seguridad/configuración: bloquea compras en modo catálogo WG de prueba    |
| M   | `src/erp/erp.config.spec.ts`            | Tests de combinaciones de flags y rechazo de configuración insegura       |
| M   | `src/erp/erp.config.ts`                 | Configuración: valida WG_LECTURAS_ACTIVAS y entorno de ensayo             |
| M   | `src/erp/erp.module.ts`                 | Configuración Nest: exporta WgApiClient para catálogo                     |
| M   | `src/erp/wg/wg-api.client.ts`           | Integración WG: GET items paginado, lista explícita, máximo local 200     |
| M   | `src/erp/wg/wg-http.spec.ts`            | Tests: HTTP loopback/mocks, errores, TLS y paginación                     |
| M   | `src/stk-item/stk-item.controller.ts`   | Catálogo: delega ambos endpoints a WgCatalogoService                      |
| M   | `src/stk-item/stk-item.module.ts`       | Configuración Nest: registra proveedor de catálogo                        |
| ?   | `src/erp/wg/wg-catalogo.mapper.ts`      | Catálogo: combina metadatos existentes con precio/disponibleWeb WG        |
| ?   | `src/erp/wg/wg-catalogo.service.ts`     | Catálogo: paginación completa, caché 30 s, single-flight, espera/bloqueos |
| ?   | `src/erp/wg/wg-catalogo.spec.ts`        | Tests de proyección, integridad, caché y errores                          |
| ?   | `src/stk-item/stk-item.wg-http.spec.ts` | Tests HTTP locales de endpoints y control mayorista simulado              |
| ?   | `docs/catalogo-wg-prueba.md`            | Documentación de implementación y limitaciones                            |

No necesita cambios frontend simultáneos para **versionar el modo de ensayo**: conserva la respuesta
existente. Sí necesita trabajo posterior para quitar la credencial general de React, resolver metadatos,
conservar precisión de cálculo y habilitar checkout. No prender estos flags en producción.

### C3 — Proyección persistente D2.2A dormida (6 archivos)

Estado: **preparatorio, no integrado**. Tiene contratos de persistencia, control de secuencia/generación,
último válido y error separado; no consulta WG ni actualiza estado de pedido. No está registrado en módulos.
Depende de C1 y del esquema de pedido/outbox de E1-2C + D1. Validación nativa actual omitida; lint pendiente.

| Git | Archivo                                                       | Categoría y finalidad                                                |
| --- | ------------------------------------------------------------- | -------------------------------------------------------------------- |
| ?   | `src/erp/proyeccion/pedido-wg-proyeccion.entity.ts`           | Integración WG/BD: proyección por pedido y fuente                    |
| ?   | `src/erp/proyeccion/pedido-wg-proyeccion.service.ts`          | Persistencia back: secuencias, generación, snapshot válido y errores |
| ?   | `src/erp/proyeccion/pedido-wg-proyeccion.service.spec.ts`     | Tests con persistencia simulada                                      |
| ?   | `src/erp/proyeccion/pedido-wg-proyeccion.integration.spec.ts` | Tests de motor descartable, condicionados por variable de binario    |
| ?   | `migrations/20261210_create_pedido_wg_proyeccion.sql`         | BD/migración manual: tabla, FK, CHECK y tres triggers                |
| ?   | `docs/erp-e1-2d2-2a-proyeccion.md`                            | Diseño, límites y procedimiento de validación                        |

### C4 — Intento de checkout WG, primera etapa (7 archivos)

Estado: **preparatorio con pruebas unitarias**, no checkout funcional. No está conectado a AppModule,
no tiene endpoint y no despacha reservas/pagos. Depende de C1 y del mapper de catálogo de C2.
No cambia outbox ni NG. Cotiza sólo MINORISTA/productos sin ajustes; no presupuesto fiscal/envío final.

| Git | Archivo                                              | Categoría y finalidad                                                        |
| --- | ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| ?   | `src/erp/checkout-wg/checkout-wg.types.ts`           | Checkout: contratos internos de intento/reserva/pago/error                   |
| ?   | `src/erp/checkout-wg/checkout-wg.quote.ts`           | Checkout: cantidades normalizadas, BigInt y precios textuales exactos        |
| ?   | `src/erp/checkout-wg/checkout-wg-intento.entity.ts`  | BD: intento aislado en back, claves/hash y DECIMAL(32,0)                     |
| ?   | `src/erp/checkout-wg/checkout-wg-intento.service.ts` | Checkout/idempotencia: UNIQUE, locks, leases, tokens y recuperación incierta |
| ?   | `src/erp/checkout-wg/checkout-wg.spec.ts`            | Tests con transacciones en memoria y WG/pago simulados                       |
| ?   | `migrations/20261212_create_checkout_wg_intento.sql` | BD: migración manual exclusiva para nueva base de ensayo vacía               |
| ?   | `docs/checkout-wg-etapa-1-intentos.md`               | Alcance, estados e integración pendiente                                     |

### C5 — Herramientas de catálogo/cohorte (10 archivos)

Estado: herramientas aisladas con tests offline, **procedimiento operativo parcialmente bloqueado**
por el supuesto de HEAD de prepare.ps1. Requieren C2 para servir catálogo híbrido, credenciales privadas,
CA y bases de ensayo; no sirven como artefacto productivo. No ejecutar serve/verify contra servicios aquí.

| Git | Archivo                                                | Categoría y finalidad                                                         |
| --- | ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| ?   | `scripts/wg-catalogo-prueba/safety.cjs`                | Seguridad/herramientas: validación de identidad, flags y destino              |
| ?   | `scripts/wg-catalogo-prueba/safety.test.cjs`           | Tests offline de barreras                                                     |
| ?   | `scripts/wg-catalogo-prueba/serve.cjs`                 | Herramienta para levantar instancia aislada; no ejecutada                     |
| ?   | `scripts/wg-catalogo-prueba/verify.cjs`                | Verificación GET de catálogo y modo minorista/integral                        |
| ?   | `scripts/wg-catalogo-prueba/prepare.ps1`               | Empaquetado HEAD + allowlist; requiere corrección antes de usar después de C1 |
| ?   | `scripts/wg-catalogo-prueba/instance.env.example`      | Configuración de ejemplo con rutas privadas y marcadores, sin credenciales    |
| ?   | `scripts/wg-catalogo-prueba/confirmacion.example.json` | Plantilla de confirmación/identidades, sin llave real                         |
| ?   | `docs/validacion-real-catalogo-wg.md`                  | Procedimiento manual y requisitos                                             |
| ?   | `docs/seleccion-cohorte-wg-prueba.md`                  | Plan GET de selección de SKU, no lista real obtenida                          |
| ?   | `docs/cohorte-wg-aprobacion.example.md`                | Plantilla vacía de aprobación humana                                          |

### C6 — Preparación de datos comerciales, uso suspendido salvo aprobación (18 archivos)

Estado: **herramientas offline verificadas y esquema mínimo**, no datos productivos ni autorización
de extracción. El plan vigente prioriza consultar WG: esta rama de trabajo sólo se ejecutaría si
Federico aprueba por escrito un faltante concreto. Depende de safety.cjs de C5, incluso en tests de motor.

| Git | Archivo                                                   | Categoría y finalidad                                                              |
| --- | --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| ?   | `scripts/wg-catalogo-datos/pack.cjs`                      | Herramienta de empaquetado/validación comercial con allowlist, hashes y aprobación |
| ?   | `scripts/wg-catalogo-datos/pack.test.cjs`                 | Tests offline con fixtures                                                         |
| ?   | `scripts/wg-catalogo-datos/fixtures.cjs`                  | Datos comerciales ficticios para pruebas; no dump NG                               |
| ?   | `scripts/wg-catalogo-datos/mysql.integration.test.cjs`    | Motor descartable; no se ejecutó en esta auditoría                                 |
| ?   | `scripts/wg-catalogo-datos/00_guard.sql`                  | BD/herramienta: comprobaciones de destino/identidad/versión                        |
| ?   | `scripts/wg-catalogo-datos/10_schema.sql`                 | Estructura mínima de ensayo; no migración productiva                               |
| ?   | `scripts/wg-catalogo-datos/30_validate.sql`               | Integridad, relaciones y conteos de carga                                          |
| ?   | `scripts/wg-catalogo-datos/40_select_grants.sql`          | Permisos SELECT limitados para ensayo                                              |
| ?   | `scripts/wg-catalogo-datos/50_inspeccionar-metadatos.sql` | Consultas de inspección propuestas; no ejecutadas contra ERP                       |
| ?   | `scripts/wg-catalogo-datos/policy.example.json`           | Política de ejemplo con exportApproved=false y marcadores                          |
| ?   | `scripts/wg-catalogo-datos/approval.example.json`         | Aprobación de ejemplo desactivada; no manifest privado                             |
| ?   | `docs/comparacion-columnas-ng-catalogo-wg.md`             | Comparación estructural de diez tablas, sin registros                              |
| ?   | `docs/compatibilidad-origen-ng-catalogo-wg.md`            | Compatibilidad MySQL 5.5 → 8 y codificación                                        |
| ?   | `docs/inventario-mysql-catalogo-wg.md`                    | Procedimiento de inventario de sólo lectura                                        |
| ?   | `docs/preparacion-datos-catalogo-wg.md`                   | Preparación propuesta, con suspensión de extracción por decisión del 12/12         |
| ?   | `docs/revalidacion-unique-catalogo-wg.md`                 | UNIQUE, duplicados y resultados históricos                                         |
| ?   | `docs/revision-esquema-ng-5.5.62.md`                      | Revisión estructural, no datos de clientes/pedidos                                 |
| ?   | `docs/validacion-scripts-datos-catalogo-wg.md`            | Evidencias históricas de motores descartables; no ejecución de hoy                 |

### C7 — Ensayo MySQL del intento de checkout (3 archivos)

Estado: **herramienta preparada, todavía sin validación nativa propia**. Necesita C4, código compilado,
MySQL 8.0.46 identificado y una base exclusiva. No usa WG ni Nave; escribe fixtures sólo al invocarse.

| Git | Archivo                                    | Categoría y finalidad                                                             |
| --- | ------------------------------------------ | --------------------------------------------------------------------------------- |
| ?   | `scripts/checkout-wg-prueba/verify.cjs`    | Herramienta manual: identidad/permisos, concurrencia y fase restart               |
| ?   | `scripts/checkout-wg-prueba/Dockerfile`    | Imagen de ensayo con instalación frozen/ignore-scripts; no imagen de backend_prod |
| ?   | `docs/checkout-wg-etapa-1-mysql-prueba.md` | Procedimiento futuro de base/usuario y ejecución manual                           |

### C8 — Auditoría y planificación Full Stack (4 archivos previos + este informe)

Estado: **documentación preparatoria**, no funcionalidades terminadas. Incluye información de arquitectura
interna que debe permanecer en un repositorio con visibilidad autorizada. No prueba contratos WG reales.

| Git | Archivo                                                  | Categoría y finalidad                                               |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| M   | `docs/delivery-routing.md`                               | Documentación: añade aviso/enlace; no cambia cálculo de delivery NG |
| ?   | `docs/checkout-ng-wg-mapa-y-plan.md`                     | Auditoría de flujo NG, riesgos y referencias posteriores            |
| ?   | `docs/plan-migracion-wg-20261212.md`                     | Matriz de cumplimiento y prioridades de aceptación                  |
| ?   | `docs/checkout-wg-direcciones-envios-contrato-y-plan.md` | Contrato de dirección/cotización propuesto, todavía no implementado |
| ?   | `docs/auditoria-precommit-wg.md`                         | Este inventario y propuesta; creado por esta tarea                  |

**Cambios ajenos a la migración:** no se detectaron archivos pendientes de otra funcionalidad. Las
tablas/herramientas comerciales constituyen una vía auxiliar ahora condicionada, no el siguiente paso
automático. No hay cambios pendientes frontend, dependencias ni lockfiles modificados.

## 3. Auditoría de seguridad

Se revisaron los 66 archivos pendientes mediante patrones de llaves privadas, URL con credenciales,
JWT, asignaciones de token/password/API key, correos/documentos y literales largos, más lectura de
contexto. Los candidatos encontrados corresponden a fixtures de tokens, ejemplos, comandos, nombres
de estados o pruebas de saneamiento; no se detectó un secreto real ni registros personales productivos
en ese conjunto. Es una revisión estática, no garantía universal de ausencia de información sensible.

No hay entre los pendientes `.env` real, llave privada, CA real, dump de registros ni cohorte comercial
real. Las SQL pendientes son estructura/guards/consultas, no backups. Los example son plantillas:
no sustituir sus marcadores por valores reales antes de incorporarlos a Git.

### Hallazgos comprobados

| Severidad                           | Evidencia                                                                                                                                                                                            | Impacto / recomendación, sin corregir ahora                                                                                                                                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Crítica, heredada**               | Comparación local privada de backend `.env` y frontend `.env`: API_TOKEN y VITE_API_BEARER_TOKEN configurados y **coincidentes**. Un bundle JS existente de frontend/dist también contiene ese valor | Prueba exposición en configuración/artefacto local, no la versión publicada actual. Retirar uso general en React, acotar rutas/autorización y rotar por procedimiento autorizado. No subir `.env` ni dist; no imprimir el valor |
| **Crítica, heredada**               | `vta_cliente.controller.ts:30`, `vta_cliente.service.ts:332`, frontend `Checkout.tsx:924`                                                                                                            | Consulta pública por CUIT aún devuelve domicilio/pin/observaciones. No está corregida por los cambios pendientes; pruebas actuales incluso esperan esos campos                                                                  |
| **Alta, exclusiones insuficientes** | `.gitignore` de ambos repositorios sin diff; pruebas de check-ignore descritas abajo                                                                                                                 | Variantes de env, certificados, perfiles y evidencias fuera de carpetas ignoradas pueden entrar con un add amplio. Proponer endurecimiento separado, no aplicarlo aquí                                                          |
| **Media, información interna**      | Documentación de hosts privados, estructura y procedimientos                                                                                                                                         | No son secretos de autenticación, pero no publicar sin revisar visibilidad/política. No se verificó si los remotos son públicos o privados                                                                                      |
| **Limitación operativa**            | HEAD backend contiene 3f4d044; controller histórico sigue 403 sin consultar servicio                                                                                                                 | Corrección ya commiteada, no nueva. No certifica que esté desplegada; tampoco resuelve CUIT o token general                                                                                                                     |

Las configuraciones privadas locales contienen credenciales de base/Nave que **no se copiaron ni
usaron para conectar**. La comparación del token se hizo en memoria y devolvió sólo un booleano.
No se auditaron llaves del historial ni registros de acceso externos; siguen como trabajo de seguridad.
No se puede deducir compromiso real, uso indebido o estado productivo a partir de esta revisión.

### `.gitignore` y exclusiones

| Ruta representativa                        | Backend ignorada | Frontend ignorada |
| ------------------------------------------ | ---------------- | ----------------- |
| `.env`                                     | Sí               | Sí                |
| `.env.production`, `.env.test`             | No               | No                |
| `private/token.json`, `private/client.cnf` | No               | No                |
| `certs/ca-local.crt`, `certs/server.key`   | No               | No                |
| `evidencias/candidatos.json`               | No               | No                |
| `.tmp/cohorte.json`                        | Sí               | No                |
| `dist/index.html`                          | Sí               | Sí                |

Son pruebas de reglas con rutas representativas, no afirmaciones de que cada archivo exista.
La existencia de `.env` local en ambos sí fue comprobada; no está tracked.
La CA pública no es una llave privada, pero es material específico de entorno y queda fuera del
artefacto versionado según las restricciones del proyecto.

Propuesta posterior: ignorar `.env.*` conservando ejemplos explícitos, carpetas privadas/evidencias,
perfiles MySQL, claves privadas, backups y paquetes de ensayo. No ignorar globalmente `*.sql` ni
eliminar el seguimiento de migraciones legítimas. Una regla de ignore tampoco protege archivos
ya tracked ni impide un add forzado: mantener allowlists e inspección del índice.

### Nunca versionar

- `.env` y variantes reales; tokens WG/Nave/Clerk/API, perfiles CNF y claves privadas.
- `ca-local.crt` de entorno y otros certificados privados/operativos según política del proyecto.
- Bundles `dist`, node_modules, caches, tsbuildinfo, ZIP/TGZ/imágenes exportadas y `.tmp`.
- `checkout.json`, confirmacion/policy/approval **reales**, contraseñas y sus archivos `_FILE`.
- Candidatos/cohortes reales, respuestas HTTP completas, evidencia comercial privada, adjuntos y logs.
- Dumps SQL/CSV/JSON de clientes, pedidos, pagos, sesiones, usuarios o payloads de outbox.
- El dump estructural externo utilizado para comparar NG: no se añade automáticamente por estar sin datos.

Los fixtures sintéticos, las plantillas vacías y los SQL de estructura sí pueden versionarse tras
revisión; compartir extensión con un dump o incluir una contraseña ficticia de test no los convierte
en credenciales productivas. No adjuntar resultados privados para demostrar que se ejecutaron tests.

## 4. Auditoría funcional y de despliegue

### Completo en su alcance local

- D2.1: tipos y mapeadores con simulaciones, sin transporte de liberar/cancelar.
- Catálogo de ensayo: paginación/caché/proyección y barreras; contratos React preservados por diseño.
- Intento: idempotencia y transiciones internas con BigInt/DECIMAL; ningún efecto remoto.
- Herramientas de datos: guards y empaquetado probados offline; evidencia histórica de MySQL separada.
- Documentación: mapa, contrato propuesto y procedimientos; no es implementación Full Stack.

### Incompleto o experimental

1. **Checkout WG no conectado.** ErpResolver mantiene NG; WG_API_ACTIVA=true sigue rechazado al arrancar.
   El intento carece de API/identidad de consumidor y presupuesto final con envío, impuestos y descuentos.
2. **Catálogo híbrido.** WgCatalogoService sigue llamando ng.leerCatalogo. Metadatos/pesos/fotos deben
   comprobarse en WG antes de extraer nada de NG. Límite de 200 por página es más restrictivo que 500
   permitido por WG, pero compatible, no un error por sí mismo.
3. **Cobros históricos/tardíos.** Adaptador heredado exige pedido remoto no histórico antes del cobro;
   REVISION local no asegura entrega al Buzón WG. No hay corrección de ese contrato en los pendientes.
4. **Direcciones/envío.** Sólo hay diseño: pin desplazado se pierde, distancia/zona dependen de React,
   tarifas aún NG y peso con fuentes distintas. No contar ese contrato como código terminado.
5. **Permisos de corte.** dm_espera sigue bloqueada por barreras readonly y usa UPDATE en duplicados;
   excepción INSERT-only no resuelta, respuestas locales siguen 503 frente a 423 solicitado.
6. **Pruebas nativas.** Proyección omite motor si no se define binario; checkout no dispone aún de una
   integración nativa ejecutada de su migración/herramienta. No confundir la cola en memoria con InnoDB.

### Riesgos sobre NG y necesidad de frontend simultáneo

El único cambio funcional tracked en compras es el rechazo al activar WG_LECTURAS_ACTIVAS.
Con flags apagados se conserva la ruta NG y pasan las regresiones, pero se agregó validación estricta
de ese flag: un valor inválido antes tolerado puede impedir el arranque. El catálogo ahora tiene un
proveedor adicional; hay que incluir juntos controller/module/service/mapper/export del cliente.
No aplicar parcialmente los nueve TS tracked omitiendo archivos untracked.

No hay diff en reservas NG, aprobación/conciliación de transferencias, webhook, checkout o stock.
Se mantiene la regla AGENTS: transferencia crea reserva; aprobar/conciliar transferencia aprobada
no mueve disponible ni comprometido. Las pruebas no prueban todos los efectos de un deploy real.

No requiere frontend simultáneo: C1, C3, C4 dormidos, C5–C7 herramientas y C8 documentos.
C2 mantiene contrato visual y permisos mayoristas existentes para ensayo, sin habilitar checkout.
Sí requerirán cambios coordinados posteriores: retirar token general, consulta CUIT mínima, nueva
cotización/pin, clave estable de intento y UI que espere reserva antes del pago. Ninguno está implementado.

### Migraciones: compatibilidad estática, no autorización

| Archivo                                    | Requisitos / efectos                                                                                                         | Juicio                                                                                                                                                                                                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261210_create_pedido_wg_proyeccion.sql` | BACK, MySQL 8.0.16+, InnoDB; requiere pedido con campos D1. Agrega FK y tres triggers, uno sobre pedido; DELIMITER/FOR SHARE | No se aplica sola ni hay guard ejecutable de identidad/base: sólo comentario. Revisar motor/esquema reales antes de usar. No compatible con ERP MySQL 5.5; no presentarla como migración puramente inerte |
| `20261212_create_checkout_wg_intento.sql`  | Sólo nueva base vacía we_tech_checkout_test, versión exacta 8.0.46, UUID/hostname esperados; una tabla aislada               | Es migración de ensayo, no instalable tal cual en we_tech_back productivo. Guards dependen de cliente batch fail-fast sin force/reconnect                                                                 |
| SQL de `wg-catalogo-datos`                 | Estructura/carga comercial de ensayo, guards y grants                                                                        | Herramientas, no migraciones de E1-2C/D1; uso condicionado por aprobación adicional                                                                                                                       |

El arranque actual no registra estas entidades ni ejecuta automáticamente estos SQL: no son necesarias
para desplegar sólo C1/C2. No se certifica versión MySQL, índices o migraciones del servidor desplegado
porque no se accedió a bases. La proyección puede impedir borrar/cambiar identidad de pedidos WG con
filas proyectadas por FK/triggers; rollback de código no implica que ese DDL sea transparente.
No borrar registros de resultado incierto ni aplicar SQL para “probar el commit”.

### Herramienta que debe revisarse antes de su commit operativo

`scripts/wg-catalogo-prueba/prepare.ps1:8` toma HEAD; `:32` rechaza si el snapshot contiene D2.1/proyección.
Hoy funciona con base previa 3f4d044 por diseño. Después de C1, HEAD contiene wg-d2-contracts.ts y la
preparación abortará aun sin activar WG. **Problema funcional comprobado por lectura**, no fallo ejecutado:
no se invocó prepare porque escribiría un artefacto. Es fallo cerrado, no fuga de datos.

Corregir después con autorización: definir base/allowlist de snapshot reproducible o ajustar política
de exclusión a la composición dormida. No quitar todos los guards. Su propio guard también hace que
C5 no sea utilizable con los HEAD futuros de esta secuencia sin esa revisión. C6 importa safety.cjs
desde C5: no presentar su carpeta como herramienta totalmente autocontenida.

## 5. Resultados de validaciones ejecutadas

No se usaron scripts lint con --fix ni builds que escribieran dist. No se instaló nada.

| Validación                                                       | Resultado                                                          | Alcance / límite                                                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Backend TypeScript completo, noEmit/incremental false            | **OK**                                                             | Sin generar tsbuildinfo                                                                                                           |
| Backend compilación con tsconfig.build y CompilerHost en memoria | **OK**, 798 salidas interceptadas                                  | Emisión JS/declaraciones/maps sin archivos; no Nest bootstrap ni empaquetado de despliegue                                        |
| Backend Jest completo                                            | **969 pasan, 0 fallan, 43 omitidos**, 68 suites pasan y 2 omitidas | Sin cache; binarios de integración deshabilitados. Mocks/HTTP local, no MySQL/WG real                                             |
| pack.test.cjs + safety.test.cjs                                  | **55 pasan, 0 fallan, 0 omitidas**                                 | Offline, fixtures temporales; no mysql.integration.test.cjs                                                                       |
| Scripts nuevos CJS                                               | **9 sintaxis OK**                                                  | node --check, no ejecución de serve/verify ni herramientas con DML                                                                |
| prepare.ps1                                                      | **AST OK**, 0 errores de parser                                    | No se ejecutó; sintaxis no resuelve el problema de HEAD                                                                           |
| JSON de ejemplo                                                  | **3 parseos OK**                                                   | No valida parámetros reales ni permisos                                                                                           |
| Frontend tests                                                   | **219 pasan, 0 fallan, 0 omitidas**                                | 27 archivos, fixtures/mocks y servidor loopback SEO                                                                               |
| Frontend TypeScript app                                          | **FALLA**, 8 diagnósticos                                          | Preexistentes en HEAD limpio; detalle abajo                                                                                       |
| Frontend TypeScript node/config                                  | **OK**                                                             | Sin emisión                                                                                                                       |
| Frontend Vite + React + Tailwind + Autoprefixer en memoria       | **OK**, 9 outputs, 0 warnings Vite                                 | Sin cargar env, sin escribir dist ni copiar public, sin ejecutar prerender SEO. No es build productivo completo ni valida runtime |
| Backend ESLint sobre los 25 TS pendientes                        | **FALLA**, 319 errores, 25 advertencias                            | fix=false/cache=false; detalle y comparación con HEAD debajo                                                                      |
| Frontend ESLint sobre proyecto                                   | **FALLA**, 12 errores, 3 advertencias en 116 archivos revisados    | Heredado, frontend sin diff                                                                                                       |
| git diff --check y cached en ambos                               | **OK**                                                             | El índice está vacío; diff normal no cubre untracked                                                                              |
| Espacios finales en 56 untracked iniciales                       | **0 hallados**                                                     | Lectura estática adicional, sin incorporar al índice                                                                              |

No se ejecutaron migraciones ni SQL reales; la sintaxis/compatibilidad de motor de las nuevas SQL
no queda validada por check de JavaScript. Las 97 pruebas históricas de herramientas de datos constan
en documentación previa: **no se repitieron ni se suman como ejecución de esta auditoría**.
Los 43 casos de motor omitidos siguen pendientes; no convertir “skip” en aprobación.

El build normal de frontend (`vite build && node scripts/prerender-seo.mjs`) carga env y consulta
`/seo/products`; puede contactar la API configurada y escribir artefactos con credenciales publicables.
Se omitió deliberadamente esa fase. La compilación en memoria no sustituye su prueba posterior con
API mock/local autorizada ni la revisión del bundle final antes de publicar.

### Ocho errores TypeScript de frontend

| Archivo/línea                                   | Código | Hallazgo                                                                                      |
| ----------------------------------------------- | ------ | --------------------------------------------------------------------------------------------- |
| `src/components/products/ProductCard.tsx:19`    | TS6133 | Importación no utilizada                                                                      |
| `src/pages/HomePage.tsx:2`, `:44`, `:53`, `:63` | TS6133 | Importaciones/variables no utilizadas, cuatro diagnósticos                                    |
| `src/utils/discounts.ts:1`                      | TS6133 | Importación no utilizada                                                                      |
| `src/services/fetchProducts.ts:324`             | TS2345 | getToken opcional no estrechado al llamar helper que exige función                            |
| `src/services/fetchProducts.ts:514`             | TS2322 | Registro de precios mayoristas puede recibir valor opcional incompatible con el tipo esperado |

Vite transpila sin realizar este chequeo estricto: que el bundle compile **no** hace desaparecer esos errores.
No se corrigieron ni se creó un cambio frontend para resolverlos en esta auditoría.

### Lint backend: qué es heredado y qué está pendiente

Comparación de texto HEAD y working tree con la misma configuración local, sin checkout ni edición.
No sustituye una ejecución completa en árbol limpio de cada futuro commit.

| TS tracked modificado  | Errores HEAD | Errores actuales |
| ---------------------- | ------------ | ---------------- |
| erp-write-policy.ts    | 0            | 0                |
| erp.config.spec.ts     | 0            | 0                |
| erp.config.ts          | 4            | 6                |
| erp.module.ts          | 0            | 37               |
| wg-api.client.ts       | 5            | 5                |
| wg-contracts.ts        | 0            | 0                |
| wg-http.spec.ts        | 4            | 9                |
| stk-item.controller.ts | 1            | 147              |
| stk-item.module.ts     | 0            | 15               |

Total de esos tracked: 14 HEAD frente a 219 actuales; otros **100 errores** corresponden a TS nuevos.
Predominan formato/prettier, usos unsafe en mocks/objetos y assertions innecesarias. Parte de los
diagnósticos de formato afectan líneas preexistentes del archivo modificado; no todos representan
un defecto de lógica nuevo, pero el árbol actual **no cumple lint**. No aplicar format/lint --fix global.

Archivos nuevos con errores: intento.service 5, intento.spec 15, proyección.integration.spec 35,
proyección.service.spec 13, proyección.service 4, catálogo.mapper 5, catálogo.spec 19 y stk-item.wg-http.spec 4.
Los tipos/mapeadores/tests D2.1 de C1 no reportaron errores ni advertencias en esta selección.
Frontend lint falla en Checkout, CheckoutBilling, ProductCard, Franquicias, HomePage, discounts,
metaPixel y wholesalePricing; las tres advertencias son react-refresh. Todo está ya en su HEAD.

## 6. Propuesta de commits y condiciones

Esta es una propuesta de organización, **no autorización ni ejecución**. No hacer commit -a, add .,
add -A ni añadir carpetas con credenciales/evidencias. El único gate listo para commit de código
independiente es C1 en su alcance interno; los demás deben aprobarse como trabajo preparatorio
con sus límites o corregirse primero. No presentar “feat” como aceptación de producción.

| Orden / mensaje recomendado                                               | Objetivo y dependencias                                       | Pruebas asociadas                                                              | Riesgos / condición                                                                                             | Excluir                                                             |
| ------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| C1 `feat(erp): definir contratos y mapeadores WG D2.1`                    | Los cinco archivos C1; base de C3/C4                          | wg-d2.mapper.spec + tsc + lint C1                                              | Apto para revisión/local; falta WG real                                                                         | Catálogo, proyección, checkout, SQL y herramientas                  |
| C2 `feat(catalogo): preparar lecturas WG en entorno aislado`              | Trece archivos C2; no requiere C3/C4                          | wg-catalogo, wg-http, stk-item.wg-http, erp.config, ng-release; suite completa | **Retener hasta decidir/corregir lint introducido**. Mantener modo test/flags apagados fuera del ensayo         | Reexport D2.1 si no se aprobó C1, proyección/checkout, privados     |
| C3 `feat(erp): preparar proyeccion local WG desactivada`                  | Seis archivos C3, requiere C1                                 | proyección.service y nativa descartable cuando se autorice                     | **Retener**: lint + motor/DDL/rollback sin evidencia nueva; no activar ni migrar                                | Registro de módulos/cron, checkout, cambios NG                      |
| C4 `feat(checkout): preparar intento WG persistente e idempotente`        | Siete archivos C4, requiere C1+C2 por imports                 | checkout-wg.spec y tsc; nativa vía C7 después                                  | **Retener** hasta aceptar/corregir lint; preparatorio, sin presupuesto final ni reservas/pagos reales           | Endpoints nuevos, outbox, React, despliegue                         |
| C5 `test(catalogo): preparar instancia WG y seleccion de cohorte`         | Diez archivos C5, usa C2                                      | safety.test, sintaxis CJS/AST y futura prueba del snapshot                     | **Bloqueado operativo** por prepare.ps1 tras C1; corregir con autorización antes de presentarlo como ejecutable | Confirmaciones reales, CA, tokens, catálogo/candidatos reales       |
| C6 `test(catalogo): versionar herramientas de datos comerciales aislados` | Dieciocho archivos C6; depende de safety de C5                | pack.test y mysql.integration descartable cuando se autorice                   | Versionable como vía auxiliar inactiva tras revisar dependencia; extracción real sigue suspendida               | Dump NG, exportaciones, approvals/policies reales, datos personales |
| C7 `test(checkout): preparar ensayo aislado MySQL del intento WG`         | Tres archivos C7, requiere C4 y binario/imagen de ensayo      | Sintaxis hoy; exercise/restart nativos pendientes                              | Se puede revisar como herramienta **no validada en motor**; no usar como smoke aprobado                         | checkout.json, perfiles admin, imágenes, dist y evidencia privada   |
| C8 `docs(wg): registrar auditorias y plan Full Stack`                     | Cinco archivos C8, después de documentos de grupos anteriores | Links/revisión de contenido; sin prueba funcional                              | Conservar fechas y distinción real/mock; verificar visibilidad autorizada antes de publicar                     | Fuentes Word privadas y anexos comerciales                          |

C3 y C4 son ramas de preparación distintas: C4 no requiere proyección C3 para funcionar internamente.
C5/C6 no son prerrequisito para exportar NG: esa extracción **no está autorizada ni es prioridad**.
El orden de commits propuesto no exige aplicar sus migraciones en ese orden ni desplegarlos juntos.
Si se retiene un grupo, retener consumidores y documentación que dependan de él o ajustar la propuesta
en otra revisión, nunca hacer un commit parcial que no compile.

## 7. Comandos exactos propuestos para el operador (NO ejecutados)

Sólo después de autorización y de resolver/aceptar expresamente los gates anteriores. Ejecutar desde
PowerShell. Las listas incluyen exclusivamente archivos de esta auditoría; si aparece otro cambio,
volver a revisar. No usar estos comandos para saltar los bloqueantes de C2–C5.

```powershell
Set-Location 'C:\Users\gabit\Desktop\Proyectos\WeTECH\Back\api-we-tech-v2'
git branch --show-current
git log -1 --format='%H %s'
git status --short --untracked-files=all
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) { throw 'Hay staged previo: detener y revisarlo, sin descartarlo' }

$wgCommitFiles = @{
  C1 = @(
    'src/erp/wg/wg-contracts.ts',
    'src/erp/wg/wg-d2-contracts.ts',
    'src/erp/wg/wg-d2.mapper.ts',
    'src/erp/wg/wg-d2.mapper.spec.ts',
    'docs/erp-e1-2d2-1-contratos.md'
  )
  C2 = @(
    'src/erp/erp-write-policy.ts',
    'src/erp/erp.config.spec.ts',
    'src/erp/erp.config.ts',
    'src/erp/erp.module.ts',
    'src/erp/wg/wg-api.client.ts',
    'src/erp/wg/wg-http.spec.ts',
    'src/stk-item/stk-item.controller.ts',
    'src/stk-item/stk-item.module.ts',
    'src/erp/wg/wg-catalogo.mapper.ts',
    'src/erp/wg/wg-catalogo.service.ts',
    'src/erp/wg/wg-catalogo.spec.ts',
    'src/stk-item/stk-item.wg-http.spec.ts',
    'docs/catalogo-wg-prueba.md'
  )
  C3 = @(
    'src/erp/proyeccion/pedido-wg-proyeccion.entity.ts',
    'src/erp/proyeccion/pedido-wg-proyeccion.service.ts',
    'src/erp/proyeccion/pedido-wg-proyeccion.service.spec.ts',
    'src/erp/proyeccion/pedido-wg-proyeccion.integration.spec.ts',
    'migrations/20261210_create_pedido_wg_proyeccion.sql',
    'docs/erp-e1-2d2-2a-proyeccion.md'
  )
  C4 = @(
    'src/erp/checkout-wg/checkout-wg.types.ts',
    'src/erp/checkout-wg/checkout-wg.quote.ts',
    'src/erp/checkout-wg/checkout-wg-intento.entity.ts',
    'src/erp/checkout-wg/checkout-wg-intento.service.ts',
    'src/erp/checkout-wg/checkout-wg.spec.ts',
    'migrations/20261212_create_checkout_wg_intento.sql',
    'docs/checkout-wg-etapa-1-intentos.md'
  )
  C5 = @(
    'scripts/wg-catalogo-prueba/safety.cjs',
    'scripts/wg-catalogo-prueba/safety.test.cjs',
    'scripts/wg-catalogo-prueba/serve.cjs',
    'scripts/wg-catalogo-prueba/verify.cjs',
    'scripts/wg-catalogo-prueba/prepare.ps1',
    'scripts/wg-catalogo-prueba/instance.env.example',
    'scripts/wg-catalogo-prueba/confirmacion.example.json',
    'docs/validacion-real-catalogo-wg.md',
    'docs/seleccion-cohorte-wg-prueba.md',
    'docs/cohorte-wg-aprobacion.example.md'
  )
  C6 = @(
    'scripts/wg-catalogo-datos/pack.cjs',
    'scripts/wg-catalogo-datos/pack.test.cjs',
    'scripts/wg-catalogo-datos/fixtures.cjs',
    'scripts/wg-catalogo-datos/mysql.integration.test.cjs',
    'scripts/wg-catalogo-datos/00_guard.sql',
    'scripts/wg-catalogo-datos/10_schema.sql',
    'scripts/wg-catalogo-datos/30_validate.sql',
    'scripts/wg-catalogo-datos/40_select_grants.sql',
    'scripts/wg-catalogo-datos/50_inspeccionar-metadatos.sql',
    'scripts/wg-catalogo-datos/policy.example.json',
    'scripts/wg-catalogo-datos/approval.example.json',
    'docs/comparacion-columnas-ng-catalogo-wg.md',
    'docs/compatibilidad-origen-ng-catalogo-wg.md',
    'docs/inventario-mysql-catalogo-wg.md',
    'docs/preparacion-datos-catalogo-wg.md',
    'docs/revalidacion-unique-catalogo-wg.md',
    'docs/revision-esquema-ng-5.5.62.md',
    'docs/validacion-scripts-datos-catalogo-wg.md'
  )
  C7 = @(
    'scripts/checkout-wg-prueba/verify.cjs',
    'scripts/checkout-wg-prueba/Dockerfile',
    'docs/checkout-wg-etapa-1-mysql-prueba.md'
  )
  C8 = @(
    'docs/delivery-routing.md',
    'docs/checkout-ng-wg-mapa-y-plan.md',
    'docs/plan-migracion-wg-20261212.md',
    'docs/checkout-wg-direcciones-envios-contrato-y-plan.md',
    'docs/auditoria-precommit-wg.md'
  )
}
$wgCommitMessages = @{
  C1 = 'feat(erp): definir contratos y mapeadores WG D2.1'
  C2 = 'feat(catalogo): preparar lecturas WG en entorno aislado'
  C3 = 'feat(erp): preparar proyeccion local WG desactivada'
  C4 = 'feat(checkout): preparar intento WG persistente e idempotente'
  C5 = 'test(catalogo): preparar instancia WG y seleccion de cohorte'
  C6 = 'test(catalogo): versionar herramientas de datos comerciales aislados'
  C7 = 'test(checkout): preparar ensayo aislado MySQL del intento WG'
  C8 = 'docs(wg): registrar auditorias y plan Full Stack'
}
```

Elegir **un solo grupo autorizado**. Estos comandos preparan el índice; no se ejecutaron durante la auditoría:

```powershell
$wgCommitId = 'C1' # Cambiar sólo al grupo expresamente autorizado y con gates cumplidos.
$wgSelectedFiles = $wgCommitFiles[$wgCommitId]
if (!$wgSelectedFiles) { throw 'Grupo no reconocido' }
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) { throw 'Hay staged previo: revisar sin descartar' }
git add -- $wgSelectedFiles
if ($LASTEXITCODE -ne 0) { throw 'Fallo preparando indice; detener y revisar' }
git diff --cached --check
if ($LASTEXITCODE -ne 0) { throw 'El indice no supera diff --check' }
git diff --cached --name-status
git diff --cached --stat
```

Revisar que sólo estén los archivos del grupo, todos sus nuevos imports y ningún secreto/dato real.
Repetir sus pruebas antes de finalizar: el éxito sobre el árbol mezclado **no prueba** cada commit
aislado. Usar una copia de verificación sin credenciales/motores externos cuando se autorice su creación;
no hacer checkout/reset del árbol actual para ensayar. No ejecutar pnpm lint del backend (lleva --fix)
ni build SEO con configuración real. Si el índice es inesperado, detenerse, no limpiarlo automáticamente.

Sólo tras esa revisión y autorización del commit concreto:

```powershell
git commit -m $wgCommitMessages[$wgCommitId]
if ($LASTEXITCODE -ne 0) { throw 'Commit no completado; revisar, sin reintentar a ciegas' }
git show --stat --oneline HEAD
git status --short --untracked-files=all
```

No hay comando de commit para frontend: está limpio. Las correcciones TypeScript/seguridad que
requiera serán cambios nuevos y necesitarán otra autorización; no crear un commit vacío.
No se propone push ni deploy después de los commits.

## 8. Riesgos de commitear hoy y recomendación

1. Un add amplio mezclaría ocho propósitos y podría incorporar material privado creado después,
   porque ignore es insuficiente. Git diff corriente no mostraba los 56 nuevos: no revisar sólo tracked.
2. Seleccionar sólo tracked dejaría imports/provider/contratos nuevos ausentes y puede romper build.
3. El éxito de Jest sobre el conjunto no demuestra que cada futuro commit sea autocontenido.
4. Lint tiene regresiones y archivos nuevos con errores. Vite pasando no implica TypeScript frontend OK.
5. Versionar SQL puede confundirse con una migración lista: una crea triggers sobre pedido y otra
   sólo admite una base de ensayo. No ejecutar ninguna por haber sido commiteada.
6. prepare.ps1 dejará de producir snapshot tras C1 hasta corregir su política de HEAD/allowlist.
7. Seguridad crítica ya presente sigue pendiente aunque frontend esté limpio y 3f4d044 esté en HEAD.
8. Documentos de diseño, herramientas con mocks y “97 pruebas históricas” no son checkout WG aceptado.

**Recomendación:** autorizar primero C1 o su revisión final independiente; decidir luego correcciones
acotadas de lint, política de snapshot e ignore, más un plan prioritario de seguridad. Ordenar los
grupos restantes con commits pequeños y pruebas aisladas. No iniciar nuevas funcionalidades Full Stack
ni preparar despliegue general hasta dejar una base de Git identificable y resolver esos gates.
La falta de WG real puede quedar documentada para commits preparatorios dormidos; **no** puede quedar
oculta al declarar integración o checkout listos. Esperar autorización del usuario antes de cualquier add/commit.
