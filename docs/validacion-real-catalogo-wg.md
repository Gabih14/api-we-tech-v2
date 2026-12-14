> V2 (14/12): el lector WG ya no depende de metadatos NG. Procedimiento y contrato
> vigentes: [catalogo-wg-v2.md](catalogo-wg-v2.md). Las instrucciones de exportacion
> o ensamblado hibrido anteriores son historicas; no autorizan extraer NG.

# Validacion real del catalogo WG — instancia aislada

> Actualización 12/12/2026: Federico confirmó identidad de la llave PRUEBA y autorizó GET completo
> MINORISTA paginado (máximo 500 por página; 200 es válido). Consultar primero WG y auditar sus
> metadatos; no ejecutar el procedimiento de exportación NG sin aprobación escrita adicional.
> El ensamblado híbrido de esta guía todavía depende de metadatos locales: esa dependencia debe
> resolverse según el [plan actualizado](plan-migracion-wg-20261212.md), no copiar NG por defecto.

Preparado el 11/12/2026. **Estado: NO VALIDADO contra WG real.** No se arranco
la instancia del catalogo ni se consulto WG en esta preparacion. Las herramientas
de datos se probaron por separado en MySQL locales descartables con datos ficticios,
sin consultar bases productivas ni el MySQL preparado de Alpine. Los resultados
reales de /yo y cinco items fueron aportados previamente por Gabriel; no validan
todavia el ensamblado de catalogo, todas sus paginas ni el acceso mayorista.

Antes de configurar MySQL, seguir [el inventario manual de solo lectura](inventario-mysql-catalogo-wg.md).
Para las bases vacías del contenedor `mysql_wetech_prueba`, ver la
[propuesta de estructura y metadatos comerciales mínimos](preparacion-datos-catalogo-wg.md).
Los scripts pasaron [validación local con datos ficticios](validacion-scripts-datos-catalogo-wg.md).
Exportación real e importación en Alpine siguen pendientes de autorización; no se realizaron.
Gabriel identifico como PRODUCCION ERP 192.168.10.7:3306/mdz3dstore y back
192.168.10.191:3308/we_tech_back. No trasladar esas conexiones a la configuracion
de pruebas ni copiar credenciales de backend_prod. Las consultas de metadatos
del inventario son una operacion separada del arranque del backend.
Para la etapa actual se exigen ambas cuentas SELECT y CATALOGO_AUTH_ME=false.

## Revision contractual y bloqueantes conocidos

1. El mapper exige booleanos para visible/esPadre/discontinuado, padre string/null,
   precio textual (hasta cuatro decimales), moneda string y disponibleWeb valido.
   Federico enumera los campos pero no confirma todos esos tipos/nulabilidades.
   Una sola fila invalida, incluso padre o articulo no visible, bloquea la lectura.
   Verificar especialmente listas inexistentes y precios null. No corregir a ciegas.
2. Se exige total numerico estable, paginas de 200 y eco exacto de pagina/porPagina.
   Confirmar que WG no limite porPagina a otro valor. Cambios durante la paginacion
   pueden invalidar la lectura; no hay snapshot transaccional documentado.
3. lista=MINORISTA puede no traer MINORISTA CON IVA. El fallback invoicePrice a
   MINORISTA es compatibilidad visual heredada, no confirmacion fiscal. MAYORISTA
   se consulta por separado. Monedas diferentes se ocultan; /dolar no esta mapeado.
4. La cobertura es la interseccion con metadatos MySQL. Total WG no equivale a
   cantidad de productos React. Revisar todos los SKU omitidos; no ocultar esa
   diferencia con un fallback de precio/stock NG.
5. **Precios sin centavos: decision funcional vigente confirmada por Gabriel.** Web-WeTECH
   `src/utils/money.ts:16` llama roundPrice y formatea con cero decimales.
   ProductCard y ProductPage lo utilizan. checkoutPricing tambien redondea a pesos.
   Se conserva formatPrice y su redondeo visual; NO es un defecto a corregir
   automaticamente ni bloquea el ensayo del catalogo minorista. El API conserva
   sus decimales originales. Antes de habilitar pagos hay que acordar la relacion
   entre importe anunciado y cobrado, por separado del formato de React.
6. GET /auth/me hace INSERT IGNORE en back.ecommerce_usuario aun con usuario existente.
   La consulta directa mayorista usa ClerkAuthGuard y MayoristaGuard reales y SELECT.
   Por defecto el arnes NO publica /auth/me: el ensayo API no necesita escribir back.
7. El filtro global HttpErrorFilter no conserva retryAfterSeconds del servicio.
   La validacion no depende de ese campo ni hace reintentos automaticos. Documentar
   la diferencia antes de disenar reintentos del frontend.
8. El TTL backend no refresca una pantalla abierta. Los GET SEO/detalle individual
   siguen siendo NG fuera del catalogo: el arnes los bloquea para evitar mezclas.
   La prueba visual puede mostrar rutas auxiliares no disponibles; registrarlas,
   no abrir toda la API para que desaparezca el error.

## Herramientas y alcance del arnes

`scripts/wg-catalogo-prueba/serve.cjs` carga el AppModule compilado y los mismos
guards API/Clerk/mayorista y filtro de errores. No reemplaza identidades, usuarios
o permisos ni se importa desde el codigo productivo. Solo publica GET/OPTIONS de
catalogo, facetas, colors y color-groups. El resto devuelve 405, incluidos pedidos,
webhooks y operaciones administrativas. /auth/me requiere opt-in independiente.

Antes del arranque coteja flags, confirmacion vigente y metadatos/grants reales
de ambas copias MySQL mediante SELECT/SHOW GRANTS. Rechaza permisos de escritura,
roles no verificables, permisos sobre otras bases y GRANT OPTION. En back permite
excepcionalmente INSERT solo en ecommerce_usuario cuando CATALOGO_AUTH_ME=true,
pero esa capacidad NO se utiliza en el procedimiento actual de cuentas SELECT.
Nunca imprime SHOW GRANTS: puede contener hashes de password en MySQL antiguo.

Ademas bloquea cualquier metodo no GET del transporte WgApiClient. Registra en
un volumen privado solo contadores GET/bloqueos y flags efectivos, nunca token,
JWT, cuerpos, datos de clientes o respuestas MySQL. No habilita rutas de diagnostico.
Los cron existentes siguen presentes pero retornan por ERP_SOLO_LECTURA y despacho
false. No ejecutar este arnes con otro conjunto de flags.

## Requisitos pendientes de acceso

- Servidor de ejecucion 192.168.10.100 y salida HTTPS a 192.168.10.50:8443. Docker
  debe salir con la IP admitida por WG, como el contenedor Node 20 ya probado.
- CA `ca-local.crt` valida para esa IP, token tienda-prueba y confirmacion ACTUAL de
  Federico de que esa entrada/token apuntan a PRUEBA. /yo no tiene campo ambiente:
  ni URL, ni puerto, ni empresa=principal prueban por si solos que sea PRUEBA.
- Confirmacion privada con caducidad menor a siete dias y anterior al 01/01/2027.
  Es un registro operativo de confianza, no una firma ni una identificacion de
  ambiente emitida por WG. Renovarla para el ensayo del 19/12 si corresponde.
  Se comprueba tambien antes de cada GET WG, no solo al arrancar: vencida, renovar
  el registro y recrear unicamente la instancia de pruebas.
- Copias ERP y back accesibles desde Docker, con tablas ya existentes compatibles.
  No restaurar ni migrar bases como parte de este procedimiento. Cuentas propias
  de prueba: SELECT limitado a cada esquema, sin ALL PRIVILEGES ni roles heredados.
  Una cuenta root con todos los permisos sera rechazada deliberadamente.
- Metadatos de ambas copias confirmados por el operador desde su inventario:
  hostname, server_id, puerto interno MySQL, esquema y CURRENT_USER. El preflight
  compara valores reales; no identifica una copia solo por el nombre o puerto.
  Si esos identificadores no distinguen el servidor de produccion, detenerse y
  acreditar el aislamiento por infraestructura antes de completar la confirmacion.
- Solo para MAYORISTA: usuario real de Clerk, misma instancia/keys de la sesion, cuyo clerkUserId ya
  figure APROBADO en la copia back. No crear roles, editar JWT ni modificar guard.
  Otro usuario real no aprobado permite comprobar 403. Necesitan salida a los
  servicios de verificacion que utilice Clerk y origen localhost:5174 autorizado.

### Separacion de requisitos: empezar por MINORISTA

| Necesidad | Minorista API | Mayorista / visual |
| --- | --- | --- |
| WG PRUEBA, CA y token catalogo; moneda confirmada | Obligatorio | Los mismos |
| Dos copias MySQL acreditadas, cuentas SELECT | Obligatorio por el AppModule y el preflight actuales | Las mismas |
| API_TOKEN_FILE y READ_API_TOKEN_FILE privados de prueba | Obligatorios para el arranque actual | Los mismos; usar solo los tokens de esta instancia en React |
| CLERK_SECRET_KEY_FILE, CLERK_PUBLISHABLE_KEY y FRONTEND_URL | Dependencia TECNICA del arranque completo actual; no se simulan keys | Tambien necesarios para autenticar |
| Sesion Clerk / usuario APROBADO en copia back | NO requerido para GET minorista | Requerido para GET mayorista |
| WHOLESALE_MIN_PURCHASE_KG | NO requerido para minorista | Valor real positivo para mayorista |
| React, tunel y acceso a /auth/me | NO requeridos para minorista | Visual anonimo sin /auth/me; visual autenticado requiere opt-in |
| Permiso INSERT en copia back.ecommerce_usuario | NO: mantener CATALOGO_AUTH_ME=false y ambas cuentas SELECT | NO en esta etapa; visual autenticado queda pendiente de resolver /auth/me sin relajar estas cuentas |

El verificador `verify.cjs --wg-prueba` existente es INTEGRAL y exige JWT aun
antes de consultar minorista. No tiene opcion minorista; no pasar una sesion
falsa ni eludir guards. Para la primera etapa usar el comando operativo GET de
la seccion siguiente. No se cambia el verificador ni se agrega un nuevo modo.

## Preparar fuente e imagen, sin tocar backend_prod

En PowerShell, desde este repositorio:

```powershell
powershell -NoProfile -File scripts/wg-catalogo-prueba/prepare.ps1 -SnapshotName wg-catalogo-validacion-minorista
```

Genera `.tmp/wg-catalogo-validacion-minorista/build`: HEAD mas la lista explicita de archivos
de catalogo y estas herramientas. No copia .env, certificados o cambios D2. No hace
commits, no limpia carpetas existentes, no arranca servicios ni usa Docker Compose.
`catalogo-snapshot.json` registra commit base y SHA-256 de cada archivo, porque
HEAD por si solo no identifica los cambios locales. Conservar ese manifiesto.
Regenerar el contexto para incluir esta guia y la plantilla actualizadas, sin
reutilizar una exportacion anterior que trate el formato sin centavos como defecto.
Si el destino ya existe, usar `-SnapshotName wg-catalogo-validacion-minorista-2`; no se
sobrescribe ni elimina la exportacion anterior.

Copiar SOLO ese contexto al servidor de pruebas, por ejemplo
`/srv/wetech-catalogo-prueba/build`, sin incluir node_modules o dist del equipo.
Los nombres/rutas siguientes corresponden exclusivamente a la nueva instancia:

```bash
docker build -t wetech-catalogo-prueba:local /srv/wetech-catalogo-prueba/build
docker image inspect wetech-catalogo-prueba:local --format '{{.Id}}'
```

Registrar ID de imagen junto al manifiesto. No ejecutar docker build desde el
directorio de desarrollo sucio ni reutilizar la imagen/volumen/nombre del backend
productivo. El Dockerfile usa Node 20 y pnpm del lockfile; no ejecuta migraciones.

## Configuracion exacta y archivos privados

Copiar `instance.env.example` a `/srv/wetech-catalogo-prueba/instance.env` FUERA
del contexto de build. Para MINORISTA completar los REEMPLAZAR de conexiones
MySQL, moneda y keys de arranque. Umbral y sesion mayorista son adicionales:
no hacen falta en esta primera etapa. Esos valores privados no se conocen aqui
ni se comprobaron conexiones efectivas; no se inventan. Flags obligatorios:

```dotenv
APP_ENV=test
PORT=3000
ERP_SOLO_LECTURA=true
TIENDA_MANTENIMIENTO=true
WG_LECTURAS_ACTIVAS=true
WG_API_ACTIVA=false
WG_DESPACHO_ACTIVO=false
WG_PAUSA=false
PEDIDO_TRANSFER_APPROVAL_ENABLED=false
CATALOGO_AUTH_ME=false
WG_API_URL=https://192.168.10.50:8443
WG_CA_CERT=/run/private/ca-local.crt
WG_API_TIMEOUT_MS=5000
FRONTEND_URL=http://localhost:5174
ALLOWED_ORIGINS=http://localhost:5174
```

Dentro de `/srv/wetech-catalogo-prueba/private`, preparar archivos con los nombres
del ejemplo: ca-local.crt, wg-token.txt, api-token.txt, read-token.txt,
clerk-secret.txt, erp-password.txt, back-password.txt y confirmacion.json basada
en confirmacion.example.json. Son ocho archivos incluyendo la CA. La clave Clerk
es necesaria por el arranque actual, no para autorizar el GET minorista.
Solo para el ensayo MAYORISTA agregar clerk-session.txt: JWT fresco sin `Bearer `,
de corta vigencia; no sustituirlo por un token API general.
Usar claves API de la instancia de pruebas, nunca las compartidas de produccion.
No incluir secretos en comandos, capturas, Git, imagen o este documento.

El arnes carga los *_FILE solo a memoria del backend. WG_CA_CERT se monta read-only;
no usar NODE_TLS_REJECT_UNAUTHORIZED=0. No mostrar docker inspect completo ni env:
contienen configuracion privada. Proteger el directorio y evidencia con permisos
del operador, por ejemplo chmod 700 para carpetas y 600 para archivos privados.

## Arrancar, verificar y detener (ejecucion manual pendiente)

Con las copias alcanzables desde ese contenedor y sin ocupar el puerto 3301:

```bash
mkdir -p /srv/wetech-catalogo-prueba/evidence
docker run -d --name wetech_catalogo_prueba \
  --label wetech.scope=catalogo-prueba \
  --cpus=1 --memory=512m \
  -p 127.0.0.1:3301:3000 --read-only --tmpfs /tmp \
  --env-file /srv/wetech-catalogo-prueba/instance.env \
  -v /srv/wetech-catalogo-prueba/private:/run/private:ro \
  -v /srv/wetech-catalogo-prueba/evidence:/evidence \
  wetech-catalogo-prueba:local node scripts/wg-catalogo-prueba/serve.cjs
docker logs --tail 5 wetech_catalogo_prueba
docker inspect wetech_catalogo_prueba --format '{{.Image}}'
```

No se usa host network ni se publica puerto a la LAN. Si MySQL esta en una red
Docker privada, agregar --network con la red DE PRUEBAS existente y verificar DNS.
No conectar a una red productiva por comodidad. No usar compose up/down del repo:
su compose define MySQL, no este ensayo, y podria actuar sobre servicios ajenos.
Los limites de CPU/RAM contienen el consumo de esta instancia; confirmar capacidad
libre antes de arrancar en 192.168.10.100. Si el proceso no cabe en esos limites,
registrarlo y revisar capacidad; no quitarlos a costa de backend_prod. No realizar
carga intensiva ni usar una copia que comparta recursos criticos sin acordarlo.

La linea ready:true y `/evidence/telemetry.json` confirman flags efectivos despues
de cargar ConfigModule; ready solo se emite tras el preflight MySQL y el listen.
Un error de preflight detiene el proceso sin imprimir excepciones o credenciales.

### Primera etapa: validacion MINORISTA sin sesion Clerk

Ejecutar sobre la instancia recien iniciada, sin abrir React. Este comando
operativo usa el cliente WG y comparador existentes, sin crear archivos de
programa ni cambiar herramientas. Hace exclusivamente GET: /yo, todas las
paginas MINORISTA y dos lecturas del catalogo servido a React. No consulta
MAYORISTA, /auth/me, NAVE o pedidos. Los secretos no aparecen en argumentos.

```bash
docker exec -i wetech_catalogo_prueba node <<'NODE'
const fs = require('node:fs'), https = require('node:https');
const s = require('./scripts/wg-catalogo-prueba/safety.cjs');
const { ConfigService } = require('@nestjs/config');
const { WgApiClient } = require('./dist/src/erp/wg/wg-api.client');
const e = process.env, report = { state: 'PENDIENTE', scope: 'MINORISTA_GET' };
let token, api;
(async () => {
  s.assertEnvironment(e);
  if (e.CATALOGO_AUTH_ME !== 'false') throw Error('Requiere modo sin registro');
  const confirmation = s.readAttestation(e);
  token = s.readSecret(e, 'WG_API_TOKEN'); api = s.readSecret(e, 'API_TOKEN');
  const ca = fs.readFileSync(e.WG_CA_CERT);
  const who = await new Promise((resolve, reject) => {
    const req = https.get('https://192.168.10.50:8443/api/servicio/yo',
      { ca, rejectUnauthorized: true, headers: { 'X-Wetech-Service-Token': token } }, res => {
        if (res.statusCode !== 200) { res.resume(); reject(Error('Identidad no disponible')); return; }
        let body = ''; res.setEncoding('utf8'); res.on('error', reject);
        res.on('data', part => { body += part; if (body.length > 65536) res.destroy(Error('Limite')); });
        res.on('end', () => { try { resolve(JSON.parse(body)); } catch { reject(Error('JSON invalido')); } });
      });
    req.setTimeout(5000, () => req.destroy(Error('Timeout'))); req.on('error', reject);
  });
  s.assertWho(who); report.identityVerified = true;
  const wg = new WgApiClient(new ConfigService({ ...e, WG_API_TOKEN: token }));
  const raw = [], ids = new Set(); let total;
  for (let p = 1; p <= 50; p++) {
    await new Promise(resolve => setTimeout(resolve, 200));
    s.assertAttestation(confirmation, Date.now());
    const page = await wg.leerItems(p, 200, 'MINORISTA');
    if (!Number.isSafeInteger(page.total) || page.total < 0 || page.total > 10000 ||
        page.pagina !== p || page.porPagina !== 200 || !Array.isArray(page.items) ||
        page.items.length > 200 || (total !== undefined && total !== page.total)) throw Error('Pagina invalida');
    total = page.total;
    for (const item of page.items) {
      if (!item || typeof item.id !== 'string' || ids.has(item.id)) throw Error('SKU invalido');
      ids.add(item.id); raw.push(item);
    }
    if (raw.length === total) break;
    if (raw.length > total || page.items.length < 200 || p === 50) throw Error('Paginacion incompleta');
  }
  const telemetry = () => JSON.parse(fs.readFileSync('/evidence/telemetry.json', 'utf8'));
  const get = async () => {
    const start = Date.now();
    const response = await fetch('http://127.0.0.1:3000/stk-item/catalogo',
      { method: 'GET', headers: { Authorization: `Bearer ${api}` }, signal: AbortSignal.timeout(30000) });
    if (response.status !== 200) throw Error('Catalogo no disponible');
    return { body: await response.json(), ms: Date.now() - start };
  };
  const before = telemetry().upstreamGets, cold = await get(), loaded = telemetry().upstreamGets;
  const warm = await get();
  report.rowsWG = raw.length;
  report.comparison = s.comparison(raw, cold.body, e.WG_CATALOGO_MONEDA);
  report.cache = { coldMs: cold.ms, warmMs: warm.ms, coldGets: loaded - before,
    warmGets: telemetry().upstreamGets - loaded, expectedPages: Math.max(1, Math.ceil(raw.length / 200)) };
  report.automaticChecksPassed = report.comparison.visible > 0 && report.comparison.priceErrors === 0 &&
    report.comparison.currencyErrors === 0 && report.comparison.stockDifferences === 0 &&
    report.cache.coldGets === report.cache.expectedPages && report.cache.warmGets === 0 &&
    cold.ms < 30000 && warm.ms < 5000 && telemetry().upstreamNonGetsBlocked === 0;
  report.state = 'RESULTADOS_MINORISTAS_PENDIENTES_DE_REVISION';
  if (!report.automaticChecksPassed) process.exitCode = 1;
})().catch(() => { process.exitCode = 1; console.error('Ensayo minorista incompleto; revisar acceso/contrato/configuracion.'); })
  .finally(() => {
    let text = JSON.stringify(report, null, 2);
    for (const secret of [token, api].filter(Boolean)) text = text.replaceAll(JSON.stringify(secret).slice(1, -1), '[redactado]');
    fs.writeFileSync('/evidence/minorista-real.json', text, { mode: 0o600 });
    console.log('Evidencia en /evidence/minorista-real.json; no implica aprobacion.');
  });
NODE
```

Para comprobar renovacion sin usuario mayorista, esperar `sleep 31` y repetir
el mismo bloque: el nuevo frio debe producir otro recorrido WG completo y ver
el stock vigente. No provocar cambios de stock mediante escrituras. Si cambia
entre la lectura WG y la del backend, registrar la comparacion inconclusa y
repetir en ventana estable. Cobertura faltante requiere revision comercial.

Este comando NO es el verificador integral: no certifica mayorista ni la prueba
concurrente de ese verificador. Su sintaxis se comprueba localmente; los GET reales
y la evidencia minorista se ejecutan manualmente en el servidor autorizado.

### Etapa adicional: verificador integral y mayorista

Solo despues del minorista, configurar umbral y sesion real. El JWT debe ser legitimo y emitido para el origen localhost:5174, que valida
ClerkAuthGuard. Una sesion emitida para shop.wetech.ar no sustituye esa prueba.
Obtenerlo mediante el login del frontend de prueba y guardarlo por un canal
privado sin imprimirlo. Ese login puede calentar la cache: cerrar las pestanas,
detener/eliminar y recrear SOLO la instancia de pruebas y ejecutar enseguida el
verificador con el JWT fresco. Durante la medicion no mantener React abierto:

```bash
docker exec wetech_catalogo_prueba node scripts/wg-catalogo-prueba/verify.cjs --wg-prueba
```

El comando es deliberadamente explicito y SOLO envia GET. Consulta /yo, recorre
MINORISTA/MAYORISTA, compara SKU/precio textual/moneda/disponibleWeb, mide frio y
caliente y verifica el contador de solicitudes WG. Comprueba 401 anonimo y acceso
mayorista con la sesion REAL. Si se proporciona clerk-regular-session.txt mediante
CLERK_REGULAR_SESSION_TOKEN_FILE comprueba tambien 403 de usuario no aprobado.
Espera 31 segundos y lanza dos GET concurrentes para probar renovacion unica.

No reintenta 401/403/429, TLS o timeout; se detiene y guarda lo obtenido. Releer
un JWT que ya caduco no demuestra un problema de permisos. Renovarlo mediante el
inicio de sesion legitimo y repetir en una instancia de pruebas recien iniciada.
No usar tokens en argumentos: se leen de los archivos montados.

Reporta en `evidence/catalogo-real.json` agregados, hash del snapshot comercial y
algunas referencias SKU de diferencias de stock; no cuerpos completos. Exit 1
si no cumple las comparaciones/cache/latencias o no completa el ensayo. Exit 0
significa comprobaciones automaticas completadas, NUNCA catalogo aprobado.
Una comparacion de stock puede resultar inconclusa si cambia durante el recorrido:
repetir sobre una ventana estable, no atribuirla automaticamente al mapper.

El verificador pausa 200ms entre GET directos y limita a 200 por ejecucion. Con
1445 filas son ocho paginas por lista. Contar GET directos MAS backendUpstreamGets
y cualquier otra instancia/token compartido frente al limite de 600/minuto.
No ejecutar ensayos de carga ni provocar 429 con tokens incorrectos. Los tiempos
y contadores se registran; no inferir cache solo porque una respuesta sea rapida.
No abrir React ni ejecutar otros consumidores simultaneamente durante esa medicion.

Para detener SOLO el ensayo, comprobar primero su etiqueta:

```bash
docker inspect wetech_catalogo_prueba --format '{{ index .Config.Labels "wetech.scope" }}'
# Continuar solo si imprime catalogo-prueba:
docker stop wetech_catalogo_prueba
docker rm wetech_catalogo_prueba
```

No borrar volumenes, redes, evidencias ni contenedores productivos. Detener el
ensayo no exige rollback SQL ni cambios de flags en backend_prod.

## Verificacion visual React (manual)

1. Tras el ensayo automatico, abrir un tunel desde el equipo de trabajo:
   `ssh -N -L 3301:127.0.0.1:3301 USUARIO@192.168.10.100`.
2. Usar una COPIA independiente de Web-WeTECH, puerto localhost:5174. Configurar
   VITE_API_URL=http://localhost:3301, las credenciales API UNICAMENTE de esta
   instancia y las keys publicas Clerk correspondientes. Nunca VITE con token WG,
   CA o claves privadas. Arrancar con `pnpm dev -- --host 127.0.0.1 --port 5174 --strictPort`.
3. Primero navegar anonimo: revisar cards/variantes/pesos/colores/imagenes, articulo
   sin stock y casos con disponibleWeb menor a existencia. Recargar tras 31s; una
   pantalla abierta no se actualiza sola. Inspeccionar Network: solo instancia
   3301, sin llamadas directas a WG ni servidor de produccion. No confirmar compras.
4. Mayorista en React requiere /auth/me, que intenta escribir aun con usuario
   existente. Mantener CATALOGO_AUTH_ME=false y usuarios exclusivamente SELECT.
   No conceder INSERT para completar esta prueba: visual autenticado queda
   pendiente de un alcance autorizado que resuelva esa incompatibilidad. La
   consulta API mayorista directa conserva sus guards y puede probarse sin /auth/me.
5. No simular respuesta de auth/me ni sobreescribir isWholesale. Comparar sesion
   aprobada, no aprobada y anonima; guardar evidencia sin JWT, datos personales
   o encabezados Authorization. Las rutas SEO/detalle no incluidas retornan 405:
   documentar la dependencia antes de ampliar el arnes.
6. Elegir SKU real con fraccion decimal y registrar por separado API/Network y
   pantalla: el API debe conservar el importe exacto, y la pantalla aplicar el
   formatPrice existente SIN centavos. Ese redondeo es el resultado esperado,
   no una falla visual. No modificar Web-WeTECH. Registrar la diferencia para
   la decision monetaria anterior a pagos, sin bloquear por ella el catalogo.

## Criterios de aprobacion

- Identidad /yo, confirmacion vigente y copias MySQL verificadas; imagen y
  catalogo-snapshot registrados. Cero cambios en backend_prod o sus variables.
- Para minorista, paginacion completa MINORISTA; MAYORISTA es una aprobacion
  adicional independiente. Sin duplicados, errores contractuales
  ni reemplazos NG silenciosos; exclusiones de SKU/moneda enumeradas y aceptadas
  por el responsable comercial, no solo totales parecidos.
- 100% de SKU publicados comparados: precio textual/moneda/disponibleWeb correctos
  en ventanas estables. Campos sin confirmacion (incluyendo IVA) pendientes
  explicitos, sin afirmar aprobacion de facturacion o checkout.
- Frio menor a 30s (limite de frescura del diseno), caliente menor a 5s como umbral
  operativo propuesto, caliente sin nuevos GET WG y renovacion concurrente con un
  solo recorrido. Si esos tiempos no se cumplen, registrar y revisar el diseno.
- Menos de 600 GET/minuto considerando todos los consumidores; cero POST WG y
  cero intentos de escritura ERP. Solo para mayorista, guards reales: 401 anonimo, 403 no aprobado,
  200 aprobado, sin convertir un error mayorista en prueba minorista aprobada.
- La validacion visual es adicional a la del API minorista: variantes, stock,
  pesos, colores y precios SIN centavos segun formatPrice. No se exige cambiarlo.
- Aprobar el catalogo NO autoriza pagos ni resuelve el criterio de importe final:
  esa decision se registra por separado antes de implementar checkout WG.
- Evidencias reales y revision humana completas. Ni las 912 pruebas previas,
  ni las pruebas offline nuevas, ni un exit 0 sustituyen esa aprobacion.

## Analisis monetario separado: no autoriza cambios de checkout

La presentacion visual sin centavos se mantiene como decision funcional, no se
modifica formatPrice y no se exige mostrar centavos en React. Eso NO determina
por si solo si el importe comercial debe ser entero o decimal: hay que decidirlo
antes de habilitar pagos, sin trasladar al cliente diferencias no anunciadas.

### Lo comprobado por codigo y lo pendiente de NAVE

- El catalogo WG entrega precio textual; el backend preserva hasta cuatro
  decimales y calcula sus minimos/promociones sin convertir importes a Number.
  El formateo React no necesita alterar esos datos de referencia.
- La llamada NAVE actual forma `amount.value = dto.total.toFixed(2)` y los
  `unit_price.value` tambien con dos decimales (`pedido.service.ts:750`, `:757`).
  Por tanto el payload puede EXPRESAR centavos sin cambiar formatPrice. Esto
  no demuestra aceptacion ni cobro exacto por NAVE: no se hizo esa prueba real.
  Un precio WG de cuatro decimales no equivale a un total cobrable de dos:
  definir la regla por renglon/total antes de serializarlo, sin usar formatPrice
  como conversor monetario.
- El pipeline actual usa Number y redondeos comerciales a pesos antes de ese
  envio (`redondearPrecio`, `checkoutPricing.normalizeBackendBasePrice`).
  toFixed(2) no recupera fracciones que ya se descartaron. No se afirma que el
  checkout actual conserve todos los centavos originales del catalogo WG.
- Los contratos internos WG tienen importes textuales y centavos enteros con
  limites; el mapper NAVE verifica ARS y deriva centavos de amount.value. Antes
  de pagos hay que revisar limites, origen string/number, reglas por renglon,
  IVA/descuentos/envio y coherencia entre total y productos. No se cambia ahora.
- `Pedido.total` es number con @Column() sin tipo decimal explicito en la
  entidad: no inferir por eso la estructura efectiva. Validar SHOW COLUMNS en
  la copia autorizada antes del checkout; no ejecutar migraciones ni modificar
  la base en este ensayo de catalogo.

**Conclusion tecnica:** es posible mantener datos/importes financieros exactos
al centavo y una vista React redondeada. No esta validado end-to-end y no basta
con que ambos formatos coexistan: el importe aceptado por el cliente debe ser
coherente con lo reservado/facturado/cobrado. No se autorizan POST NAVE/WG aqui.

### Casos concretos a decidir (ilustrativos, no compras realizadas)

| Caso futuro con cobro decimal original | Presentacion actual | Diferencia posible |
| --- | --- | --- |
| Una unidad 100.49 | 100 | NAVE 100.49 cobra 0.49 mas que la cifra mostrada |
| Una unidad 100.50 | 101 | NAVE 100.50 cobra 0.50 menos que la cifra mostrada |
| Tres unidades de 100.49 | Unidad 100; calculadora heredada parte de base 100 y da 300 sin otros ajustes | Cobrar el original 301.47 introduce 1.47 de diferencia |
| Base 100.01 con 15% | La promocion exacta a centavos es 85.01, visualmente 85 | Cobrar 85.01 difiere del 85 anunciado; normalizar base primero puede dar 85.00 |

Estos casos no prueban que hoy NG cobre mal: muestran que sustituir su politica
comercial por totales WG originales, manteniendo la vista y calculadoras, puede
cambiar el importe. Redondear solo el total final tampoco garantiza coherencia
con unidades/carrito: round(3*100.49)=301, mientras 3*round(100.49)=300.
IVA, cupones y envio pueden producir centavos aun si el precio inicial es entero.
Los ejemplos de presentacion, tres unidades y descuento se comprobaron localmente
ejecutando las funciones puras existentes, sin modificar React ni llamar a APIs.

### Alternativas propuestas, SIN implementacion

1. **Importe comercial a pesos enteros coherente con la politica vigente.**
   Conservar el precio WG original como referencia y definir explicitamente
   cuando redondear unidad, renglon, descuentos, IVA, envio y total. El backend
   genera el mismo importe anunciado; WG y NAVE reciben el importe comercial
   acordado como decimal xx.00. Requiere que Federico confirme su representacion
   contractual/contable y los ajustes admitidos; no inventar campos ni cambiar
   precios del catalogo WG. Redondear solo el total no resuelve todo.
2. **Cobro exacto con confirmacion inequívoca fuera del formateador React.**
   Si el dueno lo acepta, la pasarela tendria que mostrar el importe decimal
   exacto y obtener aceptacion ANTES del cobro, explicando que el catalogo muestra
   cifras redondeadas. Confirmar capacidad real de NAVE en sandbox. Mantener
   formatPrice no hace esta opcion automaticamente suficiente ni autorizada.
3. **Restringir temporalmente los pagos elegibles.** Permitirlos solo cuando la
   politica de calculo completa de el mismo importe anunciado y financiero,
   incluidos descuentos/IVA/envio. El resto queda consultable, sin inicio de pago,
   hasta resolver la politica. Es una alternativa futura, no una restriccion
   nueva implementada sobre NG.

Antes de pagos debe aprobarse una unica politica y demostrar con pruebas reales:
importe anunciado/acordado = total WG = amount NAVE = cobro verificado, con
identidad de pedido estable. Aprobar el catalogo minorista no satisface ese hito.

## Validacion local de estas herramientas

Se ejecutaron 7 pruebas Node (sin red ni bases) para flags/destino, caducidad,
identidad esperada, metodos/rutas denegados, bloqueo de transporte no GET,
identidad/grants MySQL y comparacion exacta comercial. Todas aprobaron.
Los scripts de arranque/verificacion pasaron `node --check`.
Se probo la exportacion limpia y su compilacion TypeScript sin ejecutar AppModule.
No se construyo imagen Docker, no se arranco instancia ni se probo Clerk real.
Las 912 pruebas backend pertenecen a la validacion anterior del catalogo; no se
presentan como un resultado real de WG ni se modifico src en esta preparacion.
