# Ensayo local React → V3 → V4 contra WG PRUEBA (actualizado 2026-12-22)

Estado: **preparado, no ejecutado. NO APTO** hasta cerrar §7. Sin reservas, pagos,
migraciones en 3309, commits ni cambios en servidores, contenedores o `.env`. La base
descartable solo se leyó (sesiones `READ ONLY` y `mysqldump --single-transaction`).

Scripts: `scripts/wg-ensayo-local/` (SQL numerados, plantilla `ensayo.env.example`,
diagnóstico `diagnostico-wg-prueba.mjs`).

## 1. Código

### 1.1 Errores V4 con código estable

Todo error de `/checkout-wg/v1/intentos` sale con `code`, `retryable` y, si
corresponde, `details.intentoId` (`checkout-wg.errores.ts`). `HttpErrorFilter`
solo reenvía `code/message/retryable/details`.

- `COTIZACION_YA_UTILIZADA` se informa **antes** de revalidar V3 (en memoria),
  con `details.intentoId` para el mismo titular; otro titular recibe 404.
- V3: el 404 de cotización inexistente sale como `COTIZACION_NO_DISPONIBLE`.

### 1.2 Frontend (`Web-WeTECH`)

`classifyWgError` clasifica por `code`; si el código falta o es desconocido,
solo por estado HTTP. El texto nunca decide (solo se muestra en `invalida`).

| code | kind | Clave | Acción |
|---|---|---|---|
| `COTIZACION_YA_UTILIZADA` + `details.intentoId` | `recuperable` | se conserva | adopta el intento y hace `GET` (sin otro POST) |
| `COTIZACION_YA_UTILIZADA` sin id | `ya_utilizada` | se descarta | nuevo presupuesto |
| `CLAVE_INTENTO_REUTILIZADA` | `clave_conflicto` | se descarta | nuevo presupuesto |
| `TRANSICION_NO_PERMITIDA`, `RELOJ_BACK_NO_VERIFICABLE` | `conflicto` | se conserva | refrescar |
| `COTIZACION_VENCIDA` / `_MODIFICADA` | `vencida` / `modificada` | se descarta | nuevo presupuesto |
| `RESERVA_LAB_LIMITE_ALCANZADO` | `limite` | se descarta | nada se envió a WG |
| `PEDIDO_LOCAL_*` + id | `revision` | se conserva | adopta el id; revisión manual |
| `WG_*` (403), `RESERVA_LAB_NO_VERIFICABLE`, `ERR_CONTEXTO_NO_CONFIGURADO` | `configuracion` | se conserva | problema del backend, no de sesión |
| `COMPRA_WG_DESHABILITADA`, `RECORRIDO_WG_CERRADO` | `cerrado` | se conserva | — |
| 401/403 sin código WG, `AMBITO_REQUERIDO` | `sesion` | se conserva | recargar |

El cliente HTTP solo acepta `details.intentoId` con formato de id. Si V4 informa
un id distinto del ya conocido, se trata como fuera de contrato. El mock replica
códigos, `details` y el orden de controles del backend.

### 1.3 Límite de reserva única (laboratorio)

`src/erp/checkout-wg/reserva-lab.limite.ts`, variable
`CHECKOUT_WG_RESERVA_UNICA_AUTORIZACION=lab-<id>`.

- **Apagado por defecto** (variable ausente). Solo se admite con `APP_ENV=test`
  y `CHECKOUT_WG_HTTP_ACTIVO=true`; un formato inválido aborta el arranque.
- Las reservas HTTP reales (`CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=true`) **exigen**
  el límite: sin él, el puerto de reservas no se construye.
- El cupo es una fila en `checkout_wg_reserva_lab` (PK `autorizacion`). Se ocupa
  en la **misma transacción** que pasa el intento a `RESERVANDO`. Si no se puede
  ocupar, el intento queda `COTIZADO` y no sale ningún ALTA.
- Antes de llamar a WG (`/yo`) hay una lectura previa: un cupo ajeno corta sin
  tráfico.
- Replays con la misma clave, `GET` y conciliación no consumen cupo: el intento
  autorizado se puede consultar y conciliar siempre.
- Otro presupuesto: 409 `RESERVA_LAB_LIMITE_ALCANZADO`. Tabla ausente, deadlock,
  falta de permiso o respuesta rara: 503 `RESERVA_LAB_NO_VERIFICABLE` (falla cerrado).
- Persiste en back: reinicios no lo liberan. El usuario de base solo tiene
  `SELECT, INSERT` sobre la tabla: la aplicación no puede liberar el cupo.
- Una nueva reserva exige un valor `lab-…` nuevo y reiniciar: un acto explícito.
- No toca el checkout NG, pedidos NG ni la preparación de pagos.

### 1.4 Identidad WG autorizada: `tienda-prueba-2`

Decisión operativa del 22/12/2026. `src/erp/checkout-wg/identidad-wg-prueba.ts`
la fija sin variables de entorno, y la usan `ReservaWgHttp` (V4), `ReservaWgPruebaHttp`
y `ensayo/reserva-unica.ts`. `/yo` debe devolver **exactamente**:

- `nombre=tienda-prueba-2`
- `origen=tienda`
- `empresa=principal`
- `permisos` = {`catalogo`, `pedidos`}

Un permiso de más, repetido o faltante rechaza. La identidad anterior,
`tienda-prueba`, también rechaza.

V5 (`cobro-financiero-wg-prueba.adapter.ts`) no se tocó: sigue exigiendo
`tienda-prueba`, así que con la llave nueva falla cerrado (los pagos siguen fuera
de alcance).

**Límites de este control.** Que `/yo` responda `tienda-prueba-2` no prueba que el
destino sea WG PRUEBA, ni que la llave no pueda escribir en la base real después
del corte. Por eso este control se suma a los demás; no reemplaza ninguno:

- doble flag;
- límite de reserva única;
- `externalId` con prefijo `test-`;
- destino fijo con huella de CA (§1.5).

Además, `empresa=principal` probablemente no distingue PRUEBA de REAL.

### 1.5 Destino WG fijo y CA con huella (arranque)

`src/erp/checkout-wg/destino-wg-lab.ts`. Con `CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=true`,
`validateErpConfig` exige lo siguiente, o el backend **no arranca**:

- `WG_API_URL` = `https://192.168.10.50:8443` (ruta vacía o `/api/servicio`);
- `WG_CA_CERT` legible y marcado como CA;
- `WG_CA_SHA256` igual a la huella de ese archivo.

Con las reservas apagadas no exige nada: V3 y las consultas no cambian.

### 1.6 CORS solo del laboratorio

`src/common/origenes-permitidos.ts`, usado por `main.ts`, por `TiendaContextService`
y por `validateErpConfig`.

Con `APP_ENV=test` y `CHECKOUT_WG_HTTP_ACTIVO=true` se aceptan **solo**
`FRONTEND_URL`/`ALLOWED_ORIGINS`, y todos deben ser `http://localhost:<puerto>` o
`http://127.0.0.1:<puerto>`. Quedan fuera de la lista histórica:

- `shop.wetech.ar`;
- `192.168.10.12:5173`;
- `localhost:3000` y `localhost:4173`.

Vacío, comodín o un origen ajeno hace fallar el arranque. Fuera del laboratorio el
comportamiento no cambia.

El flag se lee igual que en `validateErpConfig` (`TRUE` y ` true ` también cuentan
como activo): ante la duda, se aplica el modo restringido.

### 1.7 Pruebas (22/12/2026)

| Qué | Resultado |
|---|---|
| Backend, suite completa (`jest --maxWorkers=50%`) | 96 suites; 1542 pasan, 0 fallan; 45 omitidas (3 suites de integración condicionadas por entorno, igual que antes) |
| Nuevas | `identidad-wg-prueba` (16), `destino-wg-lab` (15), `origenes-permitidos` (12), `arranque-laboratorio` (6) |
| `arranque-laboratorio.spec.ts` | Lee el `ensayo.env.example` real. Comprueba que pasa `validateErpConfig`, que los proveedores están vacíos, que el CORS es solo del laboratorio y que cron, compras NG y outbox quedan cerrados. `POST /intentos` → 503 `COMPRA_WG_DESHABILITADA`, sin intento, pedido ni cupo, sin llamar a V3 ni a ningún método WG. Conciliar → 503. |
| `tsc --noEmit` / `pnpm build` | OK / OK |
| ESLint (archivos de esta tarea) | Sin errores nuevos. Quedan 17 en líneas no tocadas: `main.ts` 16, 38-44 y 66; `reserva-wg-prueba.adapter.spec.ts` 40 y 45; los 6 `no-base-to-string` de `erp.config.ts` |
| Frontend | `wgReservation` 33/33; UI y build de la página de ensayo 10/10; `tsc` OK |
| Diagnóstico WG (`node --test`) | 9/9, incluidos certificados reales generados con openssl |

**`erp-startup.spec.ts`.** Sigue fallando de forma intermitente, pero no es una
regresión:

- El proceso hijo transpila y carga todo `AppModule` con ts-node: unos 6,6 s en
  frío y 14 s de pared por corrida aislada.
- Tiene un timeout fijo de 20 s.
- Con 15 workers de jest compitiendo por la CPU se pasa: `spawnSync … ETIMEDOUT`.
- Aislado pasó 3 de 3 veces, y en la suite completa con `--maxWorkers=50%` pasa en
  14,5 s.

Para arreglarlo de raíz hay dos opciones; ninguna aplicada:

- subir el timeout del hijo;
- correr esa spec en serie.

## 2. Base de laboratorio (3309)

### 2.1 Estado verificado hoy (solo lectura)

**Identidad del servidor:**

| Dato | Valor |
|---|---|
| Hostname | `WETECH-TER-ADMIN` |
| Puerto | 3309 |
| UUID | `72f151a5-fe38-11f1-832f-1c697a4eef59` |
| Versión | 8.0.46 |
| `bind_address` | 127.0.0.1 |
| `log_bin` | 1 |
| `gtid_mode` | OFF |

**Independencia:**

- `SHOW REPLICAS` y `SHOW REPLICA STATUS` vacíos.
- 0 servidores federados, eventos o triggers; 0 tablas no InnoDB; 0 hilos `Binlog Dump`.
- Solo existe el usuario `root@localhost`.
- Solo existe la base `we_tech_back_pruebas_191`.

**`pedido`:**

- `total` es `decimal(10,2) NOT NULL`, sin default.
- `erp_camino` es `enum('NG','WG')` con default `NG`.
- Existe `consumidor_hash char(64)`.
- `external_id` no tiene índice único.
- FK `fk_pedido_delivery_config`; `pedido_item.pedidoId` → `pedido.id`.

**Faltan solo:**

- `checkout_wg_intento`;
- `checkout_wg_reserva_lab`;
- `pedido.total_wg_centavos`.

`checkout_wg_pago`, `stock_reserva*` y `pedido_wg_proyeccion` no hacen falta para
V3/V4.

**El INSERT de V4** (`materializarPedido`) escribe:

- `external_id`, `erp_camino`, `consumidor_hash`;
- `cliente_cuit`, `cliente_nombre`, `cliente_mail`;
- `total`, `total_wg_centavos`, `estado`;
- `metodo_pago`, `delivery_method`, `cliente_direccion`.

Todas existen salvo `total_wg_centavos`. También cubre las cuatro NOT NULL sin
default.

**Línea de base** (`00`, 22/12/2026 18:12, idéntica a la anterior):

- 2331 pedidos, 0 WG, 0 con total nulo;
- `suma_total` 153181713.00;
- `max_id` 2345;
- `huella_ng` 2777628410;
- 6526 ítems, `huella_items` 4165086042.

Evidencia en `D:\wg-ensayo-backend\evidencia\00-preflight-20261222-1812.txt`.

### 2.2 Respaldo recuperable

`D:\wg-ensayo-backend\respaldo\we_tech_back_pruebas_191-20261222-1813.sql`:

- generado con `mysqldump --single-transaction --routines --events --triggers --hex-blob`;
- 2,2 MB;
- SHA-256 `919e74009f5dd1df3dd5334e56a4a4c652153e788b54a4ae5fd84bae96663dcb`.

Contiene datos privados. Queda fuera del repo; no copiar ni compartir.

**Recuperabilidad probada.** Se restauró en una instancia mysqld efímera propia:

- mismos binarios 8.0.46, `--no-defaults`, 127.0.0.1:3399;
- datadir en un temporal, ya borrado.

Allí `00` dio las mismas huellas; solo cambian el puerto y el UUID.

### 2.3 Migraciones necesarias y orden

| Paso | Archivo | Qué cambia | Estado |
|---|---|---|---|
| 00 | `00-preflight.sql` | nada (lectura) | **ejecutado** |
| 01 | `01-aplicar.sql` | ver abajo | **no ejecutado** en 3309 |
| 02 | `02-postcheck.sql` | nada (lectura) | no ejecutado en 3309 |
| 04 | `04-ng-lab-base.sql` | `CREATE DATABASE wetech_nac_lab` | no ejecutado |
| — | carga de 5 tablas NG | ver §2.5 | pendiente: lo provee el dueño del ERP |
| 10 | `10-usuario-back.sql` | usuario `wg_ensayo_back` | no ejecutado |
| 11 | `11-usuario-ng-solo-lectura.sql` | usuario `wg_ensayo_ng_ro` | no ejecutado |
| 03 | `03-revertir.sql` | reversión, solo sin evidencia | — |

**Exactamente lo que cambia `01`:**

1. `CREATE TABLE checkout_wg_intento`, idéntica a la migración `20261212`:
   - PK `id`;
   - UNIQUE `clave_hash` y `external_id`;
   - CHECK de estado, importe > 0 y prefijo `test-`.
2. `ALTER TABLE pedido`:
   - `MODIFY total DECIMAL(10,2) NULL`: se conserva el tipo. La migración `20261218`
     original hace `INT` y truncaría importes; está adaptada solo aquí.
   - `ADD total_wg_centavos DECIMAL(32,0) NULL`.
   - `ADD CONSTRAINT ck_pedido_importe_por_camino`: NG con `total` y sin centavos;
     WG con centavos > 0 y sin `total`.
3. `ALTER TABLE checkout_wg_intento`:
   - `ADD pedido_id INT NULL`;
   - UNIQUE;
   - FK → `pedido(id)` RESTRICT.
4. `CREATE TABLE checkout_wg_reserva_lab`:
   - PK `autorizacion`;
   - UNIQUE `intento_id` y `external_id`;
   - FK → intento;
   - CHECK `lab-…` y `test-`.

No toca otras tablas, `pedido_item`, datos, usuarios ni la configuración del servidor.

**Para ejecutarlo hace falta:** `root@localhost` (CREATE, ALTER, REFERENCES).

**Guards de `01` y `03`:**

- base, UUID, hostname, puerto 3309 y versión;
- esquema esperado;
- 0 triggers;
- 0 pedidos WG.

En cualquier otro servidor abortan antes de la primera sentencia (probado).

### 2.4 Ensayo completo en la instancia efímera (sin tocar 3309)

Sobre la restauración del respaldo, con UUID y puerto del guard sustituidos solo en
copias temporales:

1. `01` y `03` **originales** abortan (`ABORTAR_…`); el esquema no cambia.
2. `01` aplica sin errores. `02` muestra el esquema esperado y las mismas huellas
   NG: 2331 / 2777628410 / 4165086042.
3. `10` crea el usuario. Con ese usuario, el recorrido V4 funciona:
   - INSERT de intento;
   - `SELECT … FOR UPDATE` y UPDATE;
   - INSERT del cupo;
   - el INSERT exacto de `materializarPedido`;
   - UPDATE de `pedido_id`.

   Se rechazan:
   - `UPDATE pedido`;
   - `DELETE` en intento y en cupo;
   - `UPDATE` del cupo;
   - INSERT en `pedido_item` y en `erp_outbox`;
   - `CREATE`;
   - un segundo cupo (por PK y por `intento_id`);
   - un pedido NG sin total o WG con total (CHECK);
   - un `externalId` sin `test-`.
4. Con intento, cupo y pedido WG presentes, `03` **se niega** a revertir.
   Vaciado a mano, `03` revierte, y `00` vuelve a dar exactamente la línea de base.

Nota: un DDL dentro de una transacción provoca un COMMIT implícito, aunque el DDL
sea denegado. Las pruebas negativas a mano no deben incluir DDL.

### 2.5 NG mínimo de laboratorio (sustituye 3308)

3306 y 3308 no se usan ni se leen. En el código, V3 lee del NG solo estas tablas:

| Tabla | Para qué | Cuándo |
|---|---|---|
| `bas_moneda` | cotización DOL | si algún precio WG está en DOL |
| `stk_atributo`, `stk_atributo_nodo` | Marca/Material | transferencia con ≥5 filamentos; sombra de descuentos (en segundo plano) |
| `stk_item`, `stk_precio` | ítem `ENV-*-GM-DELIVERY` | solo con envío |

Al arrancar, NG solo recibe `SELECT version()`. Si NG no conecta, Nest reintenta
9 veces cada 3 s y no arranca. **V3 no cotiza sin WG**: catálogo, precio, stock e
IVA vienen solo de WG.

Diseño:

- `04` crea `wetech_nac_lab` en la **misma** instancia 3309.
- El dueño del ERP entrega un volcado de **solo esas 5 tablas**, generado fuera de
  esta PC.
- `11` exige exactamente esas 5 tablas, sin vistas, triggers, rutinas ni eventos,
  y otorga `SELECT` **por tabla**.

Probado en la instancia efímera:

- los guards abortan fuera del 3309, si la base ya existe o si hay una tabla de más;
- el usuario lee las 5 tablas;
- se le niegan INSERT, UPDATE, DELETE, CREATE y cualquier lectura de la base back.

Carga (cuando esté autorizada), desde la consola de esta PC:

```powershell
& D:\mysql80_pruebas\server\bin\mysql.exe -h 127.0.0.1 -P 3309 -u root -p --database=wetech_nac_lab --batch < <ruta privada>\ng-5-tablas.sql
```

### 2.6 Usuarios y privilegios propuestos (sin root en la aplicación)

| Usuario | Host | Privilegios |
|---|---|---|
| `wg_ensayo_back` | `localhost` (3309) | `SELECT` en `we_tech_back_pruebas_191`; `INSERT, UPDATE` en `checkout_wg_intento`; `INSERT` en `pedido`, `checkout_wg_reserva_lab` y `discount_shadow_evaluation` |
| `wg_ensayo_ng_ro` | `localhost` (3309) | `SELECT` en las 5 tablas de `wetech_nac_lab` |

Ambos con `FAILED_LOGIN_ATTEMPTS 5`, sin privilegios globales, DDL, `FILE` ni
`DELETE`. Las claves se generan en memoria con RNG criptográfico y se anotan solo
en `D:\wg-ensayo-backend\.env`. Nunca en el repo ni en pantalla.

### 2.7 Comandos exactos (solo con autorización)

```powershell
$mysql = 'D:\mysql80_pruebas\server\bin\mysql.exe'
$dir = 'D:\Programador\Proyectos\api-we-tech-v2\scripts\wg-ensayo-local'
$ev = 'D:\wg-ensayo-backend\evidencia'
# 00 de nuevo inmediatamente antes (comparar con 00-preflight-20261222-1812.txt)
Get-Content "$dir\00-preflight.sql" -Raw | & $mysql -h 127.0.0.1 -P 3309 -u root -p --database=we_tech_back_pruebas_191 --table --init-command="SET SESSION TRANSACTION READ ONLY" | Tee-Object "$ev\00-pre-01.txt"
# Respaldo fresco si hubo cambios desde 18:13
& D:\mysql80_pruebas\server\bin\mysqldump.exe -h 127.0.0.1 -P 3309 -u root -p --single-transaction --routines --events --triggers --hex-blob --set-gtid-purged=OFF we_tech_back_pruebas_191 --result-file=D:\wg-ensayo-backend\respaldo\pre-01.sql
Get-FileHash D:\wg-ensayo-backend\respaldo\pre-01.sql -Algorithm SHA256
# 01 (sin --force; ante error: detenerse, correr 02 y decidir)
Get-Content "$dir\01-aplicar.sql" -Raw | & $mysql -h 127.0.0.1 -P 3309 -u root -p --database=we_tech_back_pruebas_191 --table
# 02 (las huellas NG deben coincidir con 00)
Get-Content "$dir\02-postcheck.sql" -Raw | & $mysql -h 127.0.0.1 -P 3309 -u root -p --database=we_tech_back_pruebas_191 --table --init-command="SET SESSION TRANSACTION READ ONLY" | Tee-Object "$ev\02-postcheck.txt"
# 04 + carga NG (§2.5)
Get-Content "$dir\04-ng-lab-base.sql" -Raw | & $mysql -h 127.0.0.1 -P 3309 -u root -p --table
# 10 / 11
function New-ClaveEnsayo { $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') }) }
$clave = New-ClaveEnsayo
(Get-Content "$dir\10-usuario-back.sql" -Raw).Replace('__CLAVE__', $clave) | & $mysql -h 127.0.0.1 -P 3309 -u root -p --database=we_tech_back_pruebas_191 --table
$claveNg = New-ClaveEnsayo
(Get-Content "$dir\11-usuario-ng-solo-lectura.sql" -Raw).Replace('__CLAVE__', $claveNg) | & $mysql -h 127.0.0.1 -P 3309 -u root -p --table
# Escribir $clave / $claveNg en D:\wg-ensayo-backend\.env sin mostrarlas; luego:
Remove-Variable clave, claveNg
```

### 2.8 Reversión

- **Sin evidencia:** `03-revertir.sql`, luego `00` y comparar.
  Para NG: `DROP USER 'wg_ensayo_ng_ro'@'localhost'; DROP DATABASE wetech_nac_lab;`.
- **Con intentos, cupos o pedidos WG:** no revertir. Restaurar `pre-01.sql` en otra
  base y conservar la del ensayo.
- **Usuarios:** `DROP USER` cuando ya no haga falta recuperar.

## 3. Diagnóstico WG (`diagnostico-wg-prueba.mjs`, solo lectura)

**Fijo en el código, sin variables que lo cambien:**

- destino `192.168.10.50:8443`;
- ruta `GET /api/servicio/yo`, sin seguir redirecciones;
- identidad `tienda-prueba-2` / `tienda` / `principal` / {`catalogo`, `pedidos`}.

**Antes de enviar la llave** (en `checkServerIdentity`) exige, o corta sin mandarla:

- TLS verificado con la CA local;
- SAN = `192.168.10.50`;
- huella SHA-256 de esa CA igual a `WG_DIAG_CA_SHA256` (**obligatoria**);
- cadena que termine en esa CA;
- vigencia;
- huella del servidor (`WG_DIAG_CERT_SHA256`), si se informa.

**Además:**

- rechaza sesiones con `NODE_TLS_REJECT_UNAUTHORIZED`, `NODE_OPTIONS`,
  `NODE_EXTRA_CA_CERTS` o `HTTPS_PROXY`;
- nunca imprime la llave ni el cuerpo;
- la llave se lee preferentemente de un archivo (`WG_DIAG_TOKEN_FILE`), para no
  tipearla.

**Estado con `tienda-prueba-2`:**

- Desde `.100`, el 22/12, ya se verificaron TLS, CA y `/yo` (HTTP 200) con la
  identidad exacta, con herramientas propias.
- Con este script todavía **no se corrió**: requiere ejecutarlo en `.100` (§4).
- Desde esta PC, `tcp` sigue dando **timeout** en 8443.

## 4. Estrategia de acceso a WG PRUEBA (sin tocar SSH, firewall ni servidores)

Hechos:

- WG PRUEBA solo es alcanzable desde `.100`.
- El túnel SSH está rechazado por configuración.
- V3 necesita WG incluso para cotizar.

Consecuencia: **desde esta PC no hay recorrido React → V3 → V4 real posible.**
Desde aquí solo se puede ensayar con el mock.

**No usar**, aunque técnicamente funcionen, porque eluden la restricción vigente:

- relés por SSH (`ssh -W`, `nc`, `socat`);
- proxies o reenvíos en `.100`;
- el puerto 443.

**Diagnóstico en `.100` sin copiar archivos ni cambiar nada.** El script viaja por
stdin y la llave se lee del archivo donde ya reside en `.100`:

```bash
ssh <usuario>@192.168.10.100 \
  'WG_DIAG_CA_CERT=<ruta CA en .100> WG_DIAG_CA_SHA256=<huella> WG_DIAG_TOKEN_FILE=<archivo llave en .100> node --input-type=module - yo' \
  < scripts/wg-ensayo-local/diagnostico-wg-prueba.mjs
```

Si `.100` no tiene `node` en el host, no instalarlo ni usar contenedores
productivos. El mismo control se hace con:

- `openssl x509 -noout -fingerprint -sha256 -in <CA>`;
- `curl --cacert <CA> https://192.168.10.50:8443/api/servicio/yo`, como se hizo el 22/12.

**Para el recorrido real hace falta una de estas decisiones, que no puedo tomar yo:**

- **A (recomendada).** El dueño de WG/red habilita temporalmente
  `192.168.10.12 → 192.168.10.50:8443`, solo durante la ventana del ensayo. Es un
  cambio de su lado, con su autorización.
- **B.** Autorizar un backend de laboratorio aislado en `.100` (proceso o contenedor
  nuevo, con su propia base descartable, sin tocar los productivos). Hoy `.100` es
  intocable.

## 5. Configuración del backend local

`ensayo.env.example` se copia a `D:\wg-ensayo-backend\.env`, fuera del repo, en el
puerto 3100. El `.env` del repo y `.env.prod` no se reutilizan.

| Grupo | Valores |
|---|---|
| Entorno | `APP_ENV=test` |
| Escrituras NG | `ERP_SOLO_LECTURA=true` |
| Despacho y API WG | `WG_API_ACTIVA=false`, `WG_DESPACHO_ACTIVO=false`, `WG_PAUSA=true` |
| Recorrido HTTP | `CHECKOUT_WG_HTTP_ACTIVO=true` |
| Reservas de prueba | `CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=false` |
| Back | `BACK_DB_*` = 127.0.0.1:3309 `we_tech_back_pruebas_191` / `wg_ensayo_back` |
| NG | `DB_*` = 127.0.0.1:3309 `wetech_nac_lab` / `wg_ensayo_ng_ro` |
| Proveedores | Nave, SMTP, Telegram, WhatsApp y Google vacíos; `SMTP_HOST=127.0.0.1:9` |
| CORS | `FRONTEND_URL` y `ALLOWED_ORIGINS` = `http://localhost:5173` |
| WG | `WG_API_URL=https://192.168.10.50:8443`, `WG_CA_CERT`, `WG_CA_SHA256`, `WG_API_TOKEN` (privados) |

**Contrastado con el código real** (no con suposiciones):

- `CheckoutWgHttpModule` se registra solo si `process.env.CHECKOUT_WG_HTTP_ACTIVO`
  es exactamente `'true'`. Por eso hay que exportarla también en el proceso
  (§6, paso 7).
- `validateErpConfig` exige `APP_ENV=test` y `ERP_SOLO_LECTURA=true`.
- Los 3 `@Cron` de pedidos se cortan con `escriturasErpBloqueadas()`.
- El outbox exige `WG_DESPACHO_ACTIVO=true` y `WG_PAUSA=false`.
- `exigirComprasHabilitadas` bloquea el checkout NG si `WG_LECTURAS_ACTIVAS=true`.

Todo esto lo verifica `arranque-laboratorio.spec.ts` sobre el archivo de ejemplo.

## 6. Procedimiento React → V3 → V4 (cuando §7 esté resuelto)

1. **Acceso** (§4, A o B). En el equipo del backend: `node $d tcp`, `tls` y `yo`
   → los tres `ok: true`. Guardar las salidas en evidencia.
2. **Base** (autorización A): §2.7 pasos 00, respaldo, 01 y 02.
3. **NG:** `04`, la carga de las 5 tablas y `11`.
4. **Back:** `10`. Guardar `SHOW GRANTS` en evidencia.
5. Completar `D:\wg-ensayo-backend\.env` en privado, con reservas en `false`.
6. Compilar:

   ```powershell
   Set-Location D:\Programador\Proyectos\api-we-tech-v2; pnpm build
   ```

7. Arrancar el backend:

   ```powershell
   Remove-Item Env:NODE_DEBUG, Env:NODE_OPTIONS, Env:NODE_TLS_REJECT_UNAUTHORIZED -ErrorAction SilentlyContinue
   $env:APP_ENV='test'; $env:ERP_SOLO_LECTURA='true'; $env:CHECKOUT_WG_HTTP_ACTIVO='true'; $env:CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS='false'
   Set-Location D:\wg-ensayo-backend; node D:\Programador\Proyectos\api-we-tech-v2\dist\src\main.js
   ```

8. **Frontend:**
   `cd Web-WeTECH; $env:VITE_API_URL='http://localhost:3100'; pnpm dev`, y abrir
   `http://localhost:5173/validacion-wg/checkout?backend=real`.
9. **Ensayo en seco:** presupuestar (V3 contra WG PRUEBA) y confirmar →
   503 `COMPRA_WG_DESHABILITADA`. Las tablas `checkout_wg_intento` y
   `checkout_wg_reserva_lab` deben seguir vacías.
10. **Autorización explícita C:**
    - SKU de prueba, cantidad 1;
    - retiro, sin cupón;
    - transferencia;
    - valor `lab-…` nuevo;
    - huella de la CA.
11. Reiniciar con `CHECKOUT_WG_RESERVAS_PRUEBA_ACTIVAS=true` y el `lab-…`. Si
    destino o CA no coinciden, el backend no arranca (§1.5). Con un navegador y una
    pestaña, confirmar **una vez**.
12. **Verificar:**
    - la vista muestra `RESERVADO`, `pedidoId` y `puedeCobrar=false`;
    - en base: 1 intento, 1 cupo y 1 pedido WG con `total` NULL;
    - otra confirmación da `RESERVA_LAB_LIMITE_ALCANZADO`.
13. Volver a reservas `false`.
    - Reserva incierta: conciliar; nunca repetir el ALTA.
    - Cierre: exportar las filas a evidencia; no borrar ni revertir.

## 7. Veredicto: **NO APTO** para autorizar la primera reserva real

Bloqueos, ninguno resoluble desde aquí sin violar las restricciones:

1. **Acceso:** esta PC no llega a `.50:8443` y V3 no cotiza sin WG. Falta la
   decisión A o B de §4.
2. **Diagnóstico con el script** en el equipo que haga el ensayo, con la huella de
   CA confirmada por WG.
3. **Autorizaciones de base:**
   - `01`/`02` en 3309;
   - `04` y la carga de las 5 tablas NG (el volcado lo debe proveer el dueño del ERP);
   - usuarios `10`/`11`.
4. **Autorización C** de la reserva única.

Listo y probado:

- el código: identidad, destino, CORS, límite y errores;
- los scripts SQL, ensayados de punta a punta sobre una restauración del respaldo;
- el respaldo verificado;
- el perfil de entorno y el test de arranque cerrado.
