# Revisión del paquete incremental NG — 09/12/2026

Conclusión: **APTO CON CONDICIONES para desplegar con NG como único camino**.
No autoriza push, migraciones en bases existentes, despliegue, activación WG ni
D2. No se identificó una regresión NG que exija cambiar código productivo en
esta revisión; se agregó una suite de comprobaciones aisladas.

## Conjunto y artefacto

La lista de 43 archivos está en `diff-e1-2c-d1.md` (exportación de la revisión
anterior). Esos 43 se incluyen por nombre en el manifiesto externo del paquete,
con sus hashes SHA-256 actuales. A ellos se añaden `src/erp/ng-release.spec.ts`
y este informe; la guía existente incorpora las condiciones descubiertas aquí.
El diff exportado es evidencia histórica, no un archivo de runtime ni parte
del commit. El paquete incluye además todos los archivos ya versionados del
proyecto: no es una copia parcial de archivos cambiados. Conserva package.json,
lockfile, configuración Nest/TypeScript, módulos, migraciones, documentos y
herramientas. Incluye `dist` recién construido; las pruebas no se compilan a
runtime por `tsconfig.build.json`.

El paquete se prepara en `.tmp/releases` mediante lista explícita de archivos
versionados del commit local. No se copia el directorio de trabajo entero:
quedan fuera `.git`, `.env`, node_modules, bases, certificados privados,
reportes temporales y el diff exportado. `release-manifest.json` contiene el
commit completo, Node de construcción, flags, lista/hash de cada entrada y
los 43 caminos revisados. El SHA-256 del ZIP y el reporte de validación se
guardan junto a él. Las dependencias no están vendorizadas: instalar mediante
el lockfile en el destino de construcción habitual. No se construyó ni ejecutó
una imagen Docker ni se conectó un daemon de despliegue.

La validación final se ejecuta **después de empaquetar**, desde una extracción
comprobada contra el manifiesto. Reutiliza las dependencias locales del mismo
lockfile, fuera del ZIP; no incluye instalación limpia en Linux. El reporte
externo registra comandos/resultados, hashes y los límites de esta evidencia.

## Revisión de los siete puntos

1. **Integridad.** Lista original de 43 archivos contrastada con Git y cubierta
   íntegramente por el ZIP/manifiesto. Código C previo, D0 aislado, D1, mapper,
   guard, DataSource, servicio histórico y migración nullable están juntos.
   `PedidoModule` importa ErpOutboxModule y registra ambos controladores/servicio.
   El build emite los nuevos módulos a `dist/src`, que es el arranque real.
2. **NG con seis false.** `ErpResolver.caminoPedidoNuevo()` devuelve NG;
   `erpProvider` sigue inyectando NgErpAdapter. Las barreras ERP retornan sin
   bloquear cuando los tres flags relevantes son false. Back no usa el
   DataSource protegido. Expiración, aprobación y conciliación conservan sus
   cuerpos previos detrás de preflights inactivos. Transferencias: reserva al
   crear; aprobación/conciliación de aprobadas sin doble movimiento de stock.
   Las diferencias intencionales visibles son el log sanitizado del webhook
   y la ruta histórica optativa; no cambian el JSON NG habitual.
3. **Histórico.** `@AuthType('read')` y `ApiTokenGuard` de clase, además del guard
   global y rate limiting. Es la misma política del GET local del pedido, sin
   nueva autorización por usuario/propiedad. No hay llamadas desde checkout,
   GET habitual o cron; sólo petición expresa al endpoint. No guarda pedido,
   no cambia camino y un 404 ordinario no invoca alta. La nueva suite HTTP
   reproduce el orden APP_GUARD ERP → throttler → guard global → guard de clase;
   prueba ausencia/token incorrecto, read válido y GET habitual sin consulta WG.
4. **Tareas WG.** El único scheduler WG es `@Interval(5000)` del worker. Con
   despacho false retorna antes de reclamar, renovar/finalizar o llamar HTTP.
   Constructores del cliente/adaptador no hacen HTTP; la conexión es perezosa.
   Las herramientas D0 son manuales y no se importan en runtime. Los cron NG
   no insertan outbox. **Límites comprobados:** el flag de lecturas no se usa;
   el endpoint manual puede llamar WG con credenciales, y un webhook de un
   pedido ya WG puede escribir outbox con despacho false. No se afirma que
   todos los métodos internos tengan una prohibición global por flags.
5. **Esquema.** Las únicas diferencias de esquema de este conjunto son outbox C
   y sus dos nullable D1. Orden obligatorio: `20261207_create_erp_outbox.sql`,
   luego `20261209_outbox_revision_pagos.sql`, ambas en back, nunca ERP. Con
   `pedido.erp_camino` ya presente, las demás migraciones A/B previas y
   `pedido.total DECIMAL(10,2)` informado, son suficientes para esta versión.
   `synchronize:false` evita alterar total por inferencia de la entidad.
   No es una instalación de cero sobre una base sin migraciones anteriores.
6. **Rollback.** DDL es aditivo respecto de los consumidores NG: no modifica
   pedido, stock ni tablas ERP, y no elimina columnas/índices. La revisión base
   `12c0864` (C) tolera la tabla nueva/nullable con despacho apagado y ausencia
   de eventos WG; versiones A/B que no la consultan también pueden conservarla.
   Esto demuestra compatibilidad de esquema por código, no un ensayo del binario
   anterior de producción, cuya identidad sigue siendo una comprobación manual.
   Mantener tabla y datos: no DROP, no volver a NOT NULL, no restauración global
   sobre pedidos posteriores. Si existen REVISION/WG, revisar recepción y
   recuperación antes de usar un backend que ignore esos eventos.
7. **Pruebas posteriores al paquete.** Ejecutar suites completas, D0 local,
   integración MySQL en proceso descartable propio y smoke del JS empaquetado
   sin arrancar main/AppModule. Resultados exactos en el reporte externo.
   El smoke exige los módulos compilados reales y prueba guards, resolución NG,
   worker deshabilitado y cliente sin credenciales antes de cualquier HTTP.

## Condiciones que bloquean ejecutar el despliegue hasta comprobarlas

| Condición | Evidencia disponible / cierre manual necesario |
| --- | --- |
| Identidad del paquete y runtime | ZIP con commit y hashes; instalar ese paquete. Dockerfile usa Node 20, mientras la validación local usa Node 22.17.1. Verificar build/arranque del runtime destino y fijar identidad de imagen si se utiliza Docker; no equivaler ZIP validado a imagen ya probada. |
| WG realmente inactivo | Seis false en todos los procesos; URL/token WG ausentes y sin overrides, o bloqueo efectivo de la ruta histórica. `WG_LECTURAS_ACTIVAS=false` por sí solo no lo impide. Prueba HTTP documenta el caso. |
| Destino NG exclusivo | Conteos `pedido.erp_camino='WG'` y outbox WG igual a cero según guía. No se consultó el destino en esta revisión. Si hay filas WG, detener y revisar, no migrar sus caminos. |
| Esquema/backup | Identidad de back, backup restaurable, prerrequisitos A/B y ejecución C→D1 por operador autorizado; verificar tipos/índices/NULL antes de arrancar. Integración usa MySQL 8.0.43 propio, no demuestra el estado del destino. |
| Ventana y reversión | Drenar instancias anteriores, conservar artefacto anterior identificable y reintentos del proveedor; confirmar compatibilidad de esa versión concreta y tratamiento de filas recibidas. No usar el rollback como reversión de DDL. |

No son defectos productivos nuevos demostrados por la suite, sino controles de
configuración, entrega y ventana necesarios para cumplir **NG exclusivo**.
Si cualquiera no se puede satisfacer, el resultado operativo pasa a NO APTO
para ejecutar el despliegue. No se activan flags ni se modifica código productivo
para resolverlos silenciosamente.

## Pendientes antes de activar WG (no bloquean la instalación NG condicionada)

- Validación D0 real y contratos WG, permisos/certificados y ambiente inequívoco.
- Decisión de diseño para bloquear lecturas/clientes WG por configuración.
- Revisión de diferencias de pagos detectadas con HTTP en vuelo; no es posible
  deshacer una operación ya enviada cambiando flags.
- Diseño de corte persistido y rollback selectivo obligatorio antes de D5,
  sin atomicidad distribuida entre ERP y back.
- Validación en MariaDB si el destino utiliza ese motor; aquí sólo MySQL 8.0.43.

Procedimiento y consultas concretas: [guía manual](despliegue-erp-e1-2c-d1.md).
