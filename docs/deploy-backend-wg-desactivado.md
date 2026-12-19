# Publicación técnica con WG apagado

19/12/2026. **NO APTO todavía para publicar**. Los bloqueantes locales se corrigieron; faltan la imagen Linux, el esquema/configuración desplegados y el procedimiento real del servidor. No se accedió a producción ni se ejecutaron migraciones, commit, merge, push o deploy.

## Correcciones y resultados

- `.dockerignore` excluye por defecto y admite solo entradas de build/fuentes TypeScript. Excluye entornos, llaves, certificados, fixtures, evidencias, backups y temporales.
- Dockerfile reemplaza COPY . . por copias explícitas; exige NODE_IMAGE inmutable; ejecuta Node directamente para recibir SIGTERM. NODE_PATH=/app/dist resuelve los imports existentes src/... sin cambiar código comercial.
- tsconfig.build.json fija rootDir para conservar dist/src/main.js al excluir herramientas/tests del contexto.
- app.module.ts incluye name=back también dentro de las opciones devueltas por la factory. Corrige la búsqueda incorrecta de DataSource durante el cierre de @nestjs/typeorm.
- main.ts habilita shutdown hooks. No se modificaron POST /pedido, reglas NG, stock ni pagos.
- El test de stock ahora espera 1: max(0,3-2)+max(0,1-5). La expectativa anterior 4 contradecía la regla vigente. Solo cambió el test.

Validaciones reales locales:

| Validación | Resultado |
|---|---|
| Regresiones NG, webhook simulado, transferencias, stock, catálogo, seguridad y cierre WG | 17 suites / 412 pruebas aprobadas |
| Pruebas de preparación/exclusión de contexto | 3 aprobadas |
| TypeScript sin emisión | PASS |
| Compilación del contexto limpio | PASS; salida src/main.js |
| Nest con MySQL simulado, fuentes y JavaScript compilado | Arranque y app.close PASS; sin error TypeORM |
| DataSources | synchronize=false, migrationsRun=false; ambos se destruyen |
| Intento WG / conciliación | 404 / 404 |
| Cotización WG autenticada | 503 WG_CATALOGO_NO_ACTIVO |
| SQL / llamadas WG / conexiones externas en el ensayo | 0 / 0 / 0 |
| Imagen Docker / SIGTERM Linux | PENDIENTE: esta sesión Windows no tiene daemon Docker disponible |

Cron se suspende únicamente en el ejecutor aislado. No se probó conectividad real a MySQL ni proveedores. Un primer comando de regresión tenía un nombre de archivo outbox incorrecto; se corrigió el comando y se ejecutaron correctamente las 17 suites. No fue un fallo del código.

## Contexto reproducible

Snapshot local final: consultar `.tmp/deploy-wg-off-context-result.json` para obtener la ruta exacta generada. Contiene 317 entradas permitidas. Hash SHA-256 del árbol: `fdf3da86baf68ee5acfc5e912b60b23f1ee7fb923f9b8074a7f7355b967fc8df`; del manifest: `550456afc4cce956353f3246de12d9290397bf49076931cd5341c3cf41df4fb0`. Evidencia del ensayo compilado: `.tmp/deploy-wg-off-compiled-smoke.json`, SHA-256 `5d107f8f4a14e39c0a301d76c2eac138083ed1503e9de815a198b3992dfd4073`. No es todavía una imagen Docker.

```sh
node --test scripts/deploy-wg-off/context.test.cjs
node scripts/deploy-wg-off/context.cjs
```

Crea una carpeta nueva .tmp/wg-off-candidate-... con context y manifest.json hermano. Solo lee archivos permitidos; nunca abre .env ni la llave privada temporal. El manifest identifica nombres, bytes y hashes, HEAD y hash del árbol del worktree. No equivale a un commit. Los detectores de secretos son complementarios: la defensa principal es la lista de entradas.

Con la ruta real devuelta:

```sh
node scripts/deploy-wg-off/verify-context.cjs /RUTA_REAL/manifest.json
```

Transferir a Alpine únicamente esa carpeta candidata y scripts/deploy-wg-off; jamás .tmp o el repositorio completos. Verificar nuevamente el manifest allí. Cambiar cualquier entrada exige regenerarlo. Documentación, ejecutores, SQL, entornos y evidencias no entran en la imagen.

## Construcción y prueba Docker pendientes

Solo en un Docker autorizado. Definir CANDIDATE_DIR y TOOLS_DIR con las rutas reales transferidas. Obtener la referencia inmutable de la base local, sin acceder a archivos privados:

```sh
docker image inspect node:20-alpine --format '{{json .RepoDigests}}'
```

Exportar NODE_IMAGE con el RepoDigest real node@sha256:...; si no existe, detenerse. No usar una etiqueta mutable. La imagen base y el acceso al registro de paquetes son requisitos del build, no conexiones a bases.

```sh
node "$TOOLS_DIR/verify-context.cjs" "$CANDIDATE_DIR/manifest.json" &&
node -e 'if(!/^.+@sha256:[a-f0-9]{64}$/.test(process.env.NODE_IMAGE||""))process.exit(1)' &&
docker build --pull=false --build-arg NODE_IMAGE="$NODE_IMAGE" \
  --iidfile "$CANDIDATE_DIR/image.id" "$CANDIDATE_DIR/context"
```

No se promete una imagen idéntica bit a bit por los scripts de instalación: registrar el ID efectivo y el lockfile. Los scripts de despliegue anteriores deben adaptarse al argumento obligatorio NODE_IMAGE.

```sh
IMAGE_ID="$(cat "$CANDIDATE_DIR/image.id")" &&
docker run --rm --pull=never --network=none --read-only \
  --cpus=1 --memory=768m --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=32m \
  --mount "type=bind,src=$TOOLS_DIR,dst=/app/scripts/deploy-wg-off,readonly" \
  "$IMAGE_ID" node scripts/deploy-wg-off/smoke.cjs --compiled
```

Repetir ese docker run agregando --signal al final. En Linux ejecuta SIGTERM real sobre el proceso Nest hijo y exige destrucción de ambos DataSources. Solo usa configuración sintética/MySQL simulado; no publica puertos. Exigir resultado.ok=true, SQL=0 y llamadas WG/externas=0. El ensayo normal exige shutdownError=null. Un fallo detiene la publicación.

```sh
docker image inspect "$IMAGE_ID" --format '{{json .Config.Cmd}}'
sha256sum "$CANDIDATE_DIR/manifest.json" "$CANDIDATE_DIR/image.id"
```

CMD debe ser node dist/src/main.js. Conservar hashes y salidas sanitizadas. El ensayo valida el compilado y hooks, no el esquema NG ni la entrega real de webhooks.

## Esquema y configuración

No se necesitan migraciones WG del intento, proyección, pago o pedido local mientras esos módulos estén apagados. No ejecutar migraciones automáticamente. Deben verificarse las dependencias ya activas de NG/V1: pedido.consumidor_hash nullable (20261214), erp_camino, stock_reserva_id, outbox E1-2C/D1 y sus UNIQUE, campos latitud/longitud de cliente_direccion_link, seis tablas discount_* de 20261215 y su configuración publicada. Shadow de descuentos consulta/escribe back aun con WG apagado; no se cambió ese comportamiento.

Consultas preparadas de solo lectura, **no ejecutadas**. Los perfiles privados son requisitos del operador, no accesos existentes supuestos:

```sh
mysql --login-path=back-auditoria --database=we_tech_back < scripts/deploy-wg-off/check-back.sql
mysql --login-path=erp-auditoria --database=mdz3dstore < scripts/deploy-wg-off/check-erp.sql
# Opcional, tras verificar tablas/columnas: solo agregados, nunca datos personales.
mysql --login-path=back-auditoria --database=we_tech_back < scripts/deploy-wg-off/check-pending.sql
```

Si una tabla aparece MISSING, detenerse antes del último SELECT de configuración de descuentos. Comparar columnas e índices con las migraciones revisadas. Si falta algo, preparar autorización separada; no aplicar SQL aquí. No copiar credenciales de backend_prod. Confirmar también compatibilidad frontend V1.

Valores explícitos previstos, no aplicados:

```dotenv
APP_ENV=production
WG_API_ACTIVA=false
WG_LECTURAS_ACTIVAS=false
WG_DESPACHO_ACTIVO=false
WG_CATALOGO_MAYORISTA_AUTORIZADO=false
CHECKOUT_WG_HTTP_ACTIVO=false
CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=false
WG_PAUSA=true
ERP_SOLO_LECTURA=false
TIENDA_MANTENIMIENTO=false
```

Preservar cron, credenciales de NG/back, Nave NG, Clerk, contexto de tienda, Maps y CORS actuales sin imprimir valores. No se requiere token WG nuevo. Comprobar flags efectivos del proceso, no solo un archivo. No activar mantenimiento o ERP de solo lectura permanentemente si NG debe seguir operando.

## Revisión Git propuesta, sin ejecutar

dev=a4612e7; main local=9e2172b; origin/main almacenada=ed11884. Son referencias locales, no prueba de versión desplegada. Respecto de origin/main, el único commit funcional exclusivo es b7bba6b (V5 financiero, 11 archivos); el resto de divergencia inversa son merges. Main local está atrasada.

Secuencia mínima de commits posteriores a autorización:

1. fix(build): aislar contexto y asegurar arranque y cierre NG. Dockerfile, .dockerignore, tsconfig.build.json, solo hunk name=back en app.module.ts y enableShutdownHooks en main.ts.
2. test(stock): ajustar expectativa al disponible por deposito. Solo stk-item.stock.spec.ts.
3. chore(deploy): agregar contexto verificable y procedimiento NG. scripts/deploy-wg-off y este documento.

Separar los cambios anteriores de esta tarea: HTTP WG (seis archivos nuevos), intento/reserva/ensayo, config ERP, import/registro CheckoutWgHttpModule, CORS Idempotency-Key, migración 20261218 y documentación/herramientas V4/V5. app.module.ts y main.ts tienen hunks de ambos propósitos: una futura selección debe ser manual con git add -p y revisión de git diff --cached. No usar git add .

Camino mínimo: rama de revisión basada en la main remota actualizada/verificada, incorporar solamente los commits 1–3 y luego merge de esa revisión a main. No requiere publicar V5 ni el HTTP WG pendiente. Si se autoriza incluir avances acumulados, commit WG separado con todos sus imports/dependencias y revisión adicional antes del merge; V5 ya tiene commit propio. No mezclar ejecutores/evidencias financieras. Repetir manifest/build/tests del árbol finalmente seleccionado: el snapshot actual no acredita un árbol alternativo.

## Publicación y reversión, después de autorización

1. Inspeccionar el script manual real: revisión, contexto limpio, NODE_IMAGE, ausencia de migraciones/seeds automáticos. Ese script no se suministró ni inspeccionó en esta sesión.
2. Identificar la imagen activa sin volcar secretos: docker container inspect backend_prod --format '{{.Image}}'. Guardar ID y etiqueta de rollback que no se sobrescriba; opcional image save a directorio privado fuera de Git. No hacer prune durante la ventana de reversión ni confiar en main local como rollback.
3. Conservar configuración privada y agregados de pedidos/outbox antes del cambio. No copiar sus contenidos a logs o al build.
4. Acreditar drenaje del proxy y reintento/recuperación de callbacks antes de detener nada. El controller espera el procesamiento y solo devuelve 200 si termina; los errores críticos se propagan. Las regresiones cubren errores/reenvíos simulados, **no garantizan que Nave reenvíe durante una caída real**. Confirmar esa política y el procedimiento privado de recuperación con el operador/proveedor. Si falta, detener la publicación.
5. Enlaces de pago emitidos pueden pagarse aunque se oculten botones. No reconocer callbacks antes de persistir ni descartarlos. No se modificó el flujo financiero NG.
6. Drenar y detener ordenadamente el backend anterior antes de arrancar el candidato con bases escritoras. Nunca dos instancias con cron NG activo. Las pruebas de imagen usan red none y no esas bases.
7. Verificar salud, catálogo NG, acceso y rutas WG cerradas sin generar pagos/reservas reales. Conservar callbacks fallidos para recuperación mediante el procedimiento verificado.
8. Rollback: drenar/detener candidato y reponer imagen exacta/configuración anterior. Mantener pedidos y outbox. No ejecutar down migrations, restaurar backups sobre pedidos nuevos, borrar registros, cambiar erp_camino o recrear cobros. Comprobar compatibilidad de la versión previa con filas creadas durante la ventana antes del cambio.
9. Comparar pendientes/agregados posteriores; recuperar callbacks con verificación financiera e identidad original. No cambiar externalId. Si no está garantizada su recepción/recuperación, no autorizar el deploy.

Pendientes para cambiar el dictamen: imagen Linux y señales aprobadas; esquema/configuración/baseline frontend acreditados; árbol final y script manual acordados; imagen anterior y recuperación de webhooks garantizadas. No se necesita continuar V5/Nave para resolverlos.
