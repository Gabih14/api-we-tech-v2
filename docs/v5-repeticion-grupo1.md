# V5 — repetición controlada del primer grupo (Etapa 1)

Estado: **preparado localmente, NO ejecutado**. No se realizaron conexiones,
GRANT, DDL, concurrencia nativa, cambios del servicio financiero ni reinicios.
No se repitieron V4, las 79 pruebas financieras anteriores ni C completa.
Etapa 2 (Nave/cobro WG) no iniciada: requiere otra autorización.

## Corrección mínima y alcance

Cuenta efectiva documentada: `v5_test@%`. La única ampliación propuesta es:

```sql
GRANT UPDATE ON `we_tech_checkout_test`.`pedido` TO 'v5_test'@'%';
```

Conserva SELECT existente, no agrega INSERT/DELETE/DDL/GRANT OPTION sobre pedido.
Permite el FOR UPDATE actual; también permite UPDATE real, aunque el servicio no
lo ejecuta. No se afirma que sea un permiso de bloqueo sin posibilidad de escritura.
No cambiar todavía a FOR SHARE ni el orden/reintentos del servicio: primero medir
el mismo código con permisos corregidos. No copiar el Host `%` a producción.

El ejecutor nuevo exige exactamente:

| Tabla | Permisos de v5_test para este ensayo |
|---|---|
| pedido | SELECT antes del GRANT; SELECT, UPDATE después. |
| checkout_wg_intento | SELECT, INSERT, UPDATE: INSERT solo para fixture. |
| checkout_wg_pago | SELECT, INSERT, UPDATE. |
| erp_outbox | SELECT, INSERT, UPDATE. |

Bloquea permisos globales, de esquema, roles adicionales, otras tablas y GRANT
OPTION. No relaja el validador original: utiliza una herramienta separada para
no modificar artefactos/evidencias previamente aprobados.

## Compilado original, sin mezclar V4 nueva

Usa la base inmutable V5 original, SHA-256
`404713d9beafe187590469009ebeda72559a3a0a060c238e91744e382a3b8b32`,
manifest `81e1ac72be3cfb30cfd18a59b5f7b12b2bfeffc0cb342be04d23c6a0b96ef092`.

No recompilar entidades actuales para este ensayo: la nueva entidad de intento
incluye pedido_id y el MySQL V5 no tiene esa migración. El overlay verifica que el
servicio financiero fuente actual coincide con el SOURCE original, y ejecuta su
JS original con la metadata V4 original. No ejecuta ninguna migración adicional.

Overlay nuevo: `.tmp/v5-grupo1-03cd686b-226e-4f05-850d-21fac300b0de.tgz`.
SHA-256: `b49737de15a4e5ad7391fbbcc5323d996c4e66d3a01b54fdb5160e3144c75594`.
Manifest: `9590526854f8a8bd2e9decfc7386d7d391abbccdae9ee1dba302755a76892b45`.

Incluye cinco herramientas/SQL y OVERLAY.json con hashes de fuente/JS financieros.
No incluye credenciales, .env, certificados, dumps, node_modules ni un compilado
nuevo. Reutiliza la imagen Node inmutable aprobada, sin construir ni instalar.
Generación local (ya realizada): `node scripts/v5-grupo1/pack.cjs`.
Un nuevo paquete cambia hash y debe revisarse antes de usarlo.

## Identidades que deben volver a comprobarse antes de ejecutar

- Contenedor `mysql_wg_v5_descartable`, ID
  `8fb14d690fda0457a912e71f756019f96ae038e0b3397f0c7ebd2bbc4c8450d4`.
- Red interna `wetech_v5_fin_test_net`, ID
  `dd93687407f88cde23ab9b814d101b62d697483da0e868e58ff64f70eb65562f`.
- Volumen `wetech_v5_fin_test_data`; hostname `wg-v5-fin-test`.
- UUID `f8a42009-fa6d-11f1-af33-e68ee01c247e`; MySQL 8.0.46.
- Imagen MySQL `sha256:6cd09145362dfe6831b14545de3d5fd6cc75c37cfd6ef8561429c1fc73518b39`.
- Imagen Node `sha256:f7f0a3a2f851d26560bd381e810e12f099a5c20ff480d021b82a7bfe8cbc748f`.

No usar el MySQL del pedido local ni mysql_wetech_prueba. No mostrar Config.Env:
el MySQL V5 original contiene su secreto de inicialización allí.

## Autorizaciones puntuales pendientes

1. **Transferencia/inspección:** aprobar overlay/hash y directorio nuevo grupo1-r1.
   Solo lectura SQL/metadata; todavía no GRANT ni creación de intento.
2. **GRANT:** aprobar exclusivamente la sentencia anterior y la identidad fijada.
   Después, inspección de permisos y un SELECT FOR UPDATE que termina en ROLLBACK.
3. **Monogrupo:** aprobar un intento ficticio nuevo, una entrada financiera
   simulada, dos pools y 16 registrarVerificado, dejando resultado durable para
   revisión. No borrar después, despachar, ejecutar C completa ni repetir solo.

Ninguno de estos pasos se ejecutó durante esta preparación. No resetear los 24
deadlocks históricos ni los contadores 1142/1205/1213.

## Comandos futuros en Alpine — detenerse entre autorizaciones

El operador `wetech` debe copiar el overlay y .sha256 a un directorio NUEVO:

```sh
set -eu
umask 077
cd /home/wetech/wetech-v5-financiero-prueba
test ! -e grupo1-r1
mkdir -m 700 grupo1-r1
cd grupo1-r1
mkdir -m 700 overlay evidence
# DETENERSE para copiar el archivo aprobado y su .sha256; no copiar perfiles.
```

Después de la copia autorizada:

```sh
sha256sum -c v5-grupo1-03cd686b-226e-4f05-850d-21fac300b0de.tgz.sha256
test "$(sha256sum v5-grupo1-03cd686b-226e-4f05-850d-21fac300b0de.tgz | cut -d ' ' -f 1)" = b49737de15a4e5ad7391fbbcc5323d996c4e66d3a01b54fdb5160e3144c75594
tar -xzf v5-grupo1-03cd686b-226e-4f05-850d-21fac300b0de.tgz -C overlay
(cd overlay && sha256sum -c INPUTS.sha256)
```

Función de preflight: ejecutar antes de cada paso. Guardar sus campos sanitizados
en evidence; cotejar volumen, CreatedAt/driver/labels y estado con A/B originales.
Si falta memoria libre para el runner de 512 MiB, detenerse; no liberar recursos
ni cambiar límites de otros servicios automáticamente.

```sh
v5g1_preflight() {
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{.Id}}')" = 8fb14d690fda0457a912e71f756019f96ae038e0b3397f0c7ebd2bbc4c8450d4
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{.Image}}')" = sha256:6cd09145362dfe6831b14545de3d5fd6cc75c37cfd6ef8561429c1fc73518b39
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{.Config.Hostname}}')" = wg-v5-fin-test
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{.State.Status}}')" = running
  test "$(docker network inspect wetech_v5_fin_test_net --format '{{.Id}}')" = dd93687407f88cde23ab9b814d101b62d697483da0e868e58ff64f70eb65562f
  test "$(docker network inspect wetech_v5_fin_test_net --format '{{.Internal}}')" = true
  test "$(docker network inspect wetech_v5_fin_test_net --format '{{len .Containers}}')" = 1
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{len .NetworkSettings.Networks}}')" = 1
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{len .HostConfig.PortBindings}}')" = 0
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{.HostConfig.PublishAllPorts}}')" = false
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{.HostConfig.Privileged}}')" = false
  test "$(docker container inspect mysql_wg_v5_descartable --format '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}:{{.Destination}}{{end}}{{end}}')" = wetech_v5_fin_test_data:/var/lib/mysql
  test "$(sha256sum ../v5-financiero-d93bffeb-a3d4-4f74-acec-df79dfd767eb.tgz | cut -d ' ' -f 1)" = 404713d9beafe187590469009ebeda72559a3a0a060c238e91744e382a3b8b32
  test "$(sha256sum overlay/INPUTS.sha256 | cut -d ' ' -f 1)" = 9590526854f8a8bd2e9decfc7386d7d391abbccdae9ee1dba302755a76892b45
  (cd overlay && sha256sum -c INPUTS.sha256 >/dev/null)
  docker volume inspect wetech_v5_fin_test_data --format 'name={{.Name}} created={{.CreatedAt}} driver={{.Driver}} labels={{json .Labels}}'
}
```

Runner efímero; /baseline y /probe son readonly. Root solo se usa en inspección y
métricas; el servicio usa v5_test y el validador exacto anterior.

```sh
v5g1_node() {
  local permission="$1"
  shift
  docker run --rm -i --pull=never --read-only --user "$(id -u):$(id -g)" \
    --network wetech_v5_fin_test_net --cpus=1 --memory=512m --memory-swap=512m \
    --cap-drop=ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,size=32m \
    --mount "type=bind,src=$PWD/../artifact,dst=/baseline,readonly" \
    --mount "type=bind,src=$PWD/overlay,dst=/probe,readonly" \
    --mount "type=bind,src=$PWD/../private/root.json,dst=/run/private/root.json,readonly" \
    --mount "type=bind,src=$PWD/../private/app.json,dst=/run/private/app.json,readonly" \
    --mount "type=bind,src=$PWD/evidence,dst=/evidence" \
    -e NODE_PATH=/work/node_modules:/baseline/dist -e APP_ENV=test \
    -e TIENDA_MANTENIMIENTO=true -e ERP_SOLO_LECTURA=true -e WG_API_ACTIVA=false \
    -e WG_DESPACHO_ACTIVO=false -e WG_LECTURAS_ACTIVAS=false \
    -e CHECKOUT_WG_HTTP_ACTIVO=false -e CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=false \
    -e V5_G1_MANIFEST_SHA256=9590526854f8a8bd2e9decfc7386d7d391abbccdae9ee1dba302755a76892b45 \
    -e "V5_G1_AUTORIZACION=$permission" \
    --entrypoint node sha256:f7f0a3a2f851d26560bd381e810e12f099a5c20ff480d021b82a7bfe8cbc748f "$@"
}
v5g1_preflight
v5g1_node INSPECCIONAR_GRUPO1_V5 /probe/scripts/v5-grupo1/run.cjs inspect-before
(cd evidence && sha256sum -c inspect-before.json.sha256)
```

**DETENERSE para autorización GRANT.** Solo después:

```sh
v5g1_preflight
v5g1_node CONCEDER_UPDATE_PEDIDO - <<'NODE'
const a=require('node:assert/strict'),fs=require('node:fs');
const H=require('/probe/scripts/v5-grupo1/common.cjs');
H.autorizar('CONCEDER_UPDATE_PEDIDO');
(async()=>{
 const {C,c}=H.perfil(true),conn=await require('mysql2/promise').createConnection(C.opciones(c));
 try{
  const q=async(s,p)=>(await conn.query(s,p))[0];const identity=await H.identidad(q,c);
  const baseline=H.leerEvidencia('inspect-before');a.deepEqual(await H.protegido(q),baseline.protegido);await H.libre(q);
  const show=async()=>(await q("SHOW GRANTS FOR 'v5_test'@'%'")).map(r=>String(Object.values(r)[0]));
  const before=await show();H.validarPermisos(before,false);
  const sql=fs.readFileSync('/probe/scripts/v5-grupo1/grant-pedido.sql','utf8').replace(/--[^\n]*/g,'').trim();
  a.equal(sql,"GRANT UPDATE ON `we_tech_checkout_test`.`pedido` TO 'v5_test'@'%';");
  await q(sql);const after=await show();H.validarPermisos(after,true);
  a.deepEqual(await H.protegido(q),baseline.protegido);
  H.evidencia('grant',{identity,antes:before,despues:after,sqlSha256:H.sha(sql),datosSinCambios:true});
  console.log('GRANT limitado verificado');
 }finally{await conn.end();}
})().catch(()=>{console.error('DETENER; no repetir ni modificar permisos adicionales');process.exitCode=1;});
NODE
v5g1_preflight
v5g1_node INSPECCIONAR_GRUPO1_V5 /probe/scripts/v5-grupo1/run.cjs inspect-after
(cd evidence && sha256sum -c grant.json.sha256 && sha256sum -c inspect-after.json.sha256)
```

**DETENERSE para autorizar el monogrupo**, con todos los IDs, hash del overlay,
hashes de inspecciones y GRANT, estado residual y namespace libre comprobados.

```sh
v5g1_preflight
v5g1_node REPETIR_SOLO_GRUPO1_V5 /probe/scripts/v5-grupo1/run.cjs run
(cd evidence && sha256sum -c entrada.json.sha256 && sha256sum -c avisos.json.sha256 \
 && sha256sum -c resultados.json.sha256 && sha256sum -c validacion.json.sha256)
```

No ejecutar `scripts/v5-financiero-mysql/exercise.cjs exercise`. No lanzar otros
casos ni repetir si falla. Conservar entrada/fixture/evento/ledger para revisión.

## Qué observa y qué NO cambia

Conserva intento residual d3f3e6b4-3471-482f-90b8-90d552883446 y todos los pedidos.
Usa solo pedido ficticio 64/test-fin-v5-63, si sigue libre; no elige otro ni limpia.
Genera un intento y operación/referencia nuevos test-, guarda entrada+SHA ANTES
de escribir y lanza ocho avisos por pool, sin reenvíos propios del ejecutor.

`allSettled` espera todos los avisos, incluso throws síncronos; `avisos.json` se
guarda antes de consultar métricas finales. Solo después se cierran conexiones.
Captura errno original en QueryRunner sin SQL/parametrización/payload: 1142/1143
permanentes, 1213 deadlock, 1205 timeout, 1062 conflicto UNIQUE. No los agrupa como
un simple 503. Los reintentos internos existentes del servicio permanecen iguales.
Su política genérica sigue pendiente de revisión DESPUÉS de observar este grupo.

Cuenta errores globales antes/después y deltas: 24 históricos no son 24 nuevos.
No resetea contadores. Si hay deadlocks recuperados, informar cantidad; cualquier
aviso fallido invalida el grupo. Una traza adicional de InnoDB podrá obtenerse con
lectura administrativa autorizada, conservando el texto crudo privado.

Aceptación: 16 respuestas exitosas, 1 ledger/1 COBRO, mismos IDs y operación,
10001 centavos/100.01, pedido 64 vinculado, intento REVISION y preparación intacta,
ningún pedido modificado/aprobado ni puerto de cobro invocado. Compara hashes de
centinelas, residual y todos los datos de otros namespaces antes/después.

## Validación local y entrega

14 pruebas NUEVAS offline aprobadas: permisos exactos/bloqueos, clasificación de
errores, drenaje de 16 promesas aun con errores tempranos, deltas y GRANT único.
Sintaxis Node correcta. Hashes del baseline y servicio fuente coinciden. Esto NO
es validación MySQL del monogrupo: no se ejecutó ninguna conexión ni GRANT.

Archivos nuevos: scripts/v5-grupo1/{common.cjs,run.cjs,pack.cjs,offline.test.cjs,
grant-pedido.sql} y esta guía. Servicio financiero, scripts V5 originales y
artefactos/evidencias A/B/C anteriores se conservaron sin cambios.

Siguiente paso mínimo: autorizar transferencia/inspección, después el GRANT
limitado y después el único grupo. Con ese resultado se decide la corrección de
reintentos/locks si hiciera falta y se habilita el trabajo de Etapa 2. Nave sandbox,
verificador/webhook, despacho /cobro y conciliación no se implementaron aquí.
