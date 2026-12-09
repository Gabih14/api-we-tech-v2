# Auditoría D0 y comandos manuales — 09/12/2026

No se ejecutaron consultas a WG ni producción. Esta revisión no modifica las
herramientas ni el código productivo. D0 no está validada contra el entorno real.

## Resultado de la auditoría

| Control | Resultado |
| --- | --- |
| Sólo GET | Confirmado: transporte fija GET; rutas CLI cerradas. Cancelación sólo genera un plan. |
| Salida privada | El CLI no imprime tokens, IDs, datos personales ni cuerpos completos. Proyección con lista cerrada. |
| TLS | HTTPS obligatorio, CA explícita, `rejectUnauthorized:true`, sin redirecciones, timeout 5 s y límite 1 MiB. No hay opción CLI de desactivar TLS. |
| Entorno antes del token | Exige 200 y `modo:PRUEBA` sin token. **Bloqueo documental:** el Word oficial indica que `/api/estado` no existe en 8443. La herramienta se bloqueará si esa instalación sigue igual. |
| Identidad/permisos | HTTP distinto de 200 en `/yo` bloquea. **Falta:** 200 no exige nombre `tienda-prueba`, origen ni permisos; sólo informa algunos booleanos. |
| Errores | Red/TLS/timeout y autenticación fallan sin filtrar excepción. **Falta diagnóstica:** el CLI pierde causa/código de 401/403; un 403 HTML se informa como JSON inválido. |
| Histórico | Nunca reintenta ni recrea. **Falta:** 401/403/500 del histórico vuelven como informe normal, con salida CLI 0. No usar exit code como PASS. |
| Variables del runtime | No controla `NODE_DEBUG`/`NODE_OPTIONS`: diagnósticos HTTP o instrumentación pueden filtrar datos fuera de su logger. Ejecutar en sesión limpia. |
| Cobertura | 24 tests locales aprobados otra vez. Cubren configuración, modo REAL/ausente, 403 de identidad, redirect, JSON/HTML/tamaño y sanitización. No realizan handshake TLS ni prueban timeout real. |

Se hicieron además comprobaciones en memoria, sin archivos nuevos ni sockets:
estado 404 bloquea antes del token; `/yo` 200 con identidad incorrecta **permite**
consultar histórico; histórico 500 **retorna normalmente**; errores simulados
ECONNREFUSED, certificado vencido, hostname inválido y aborto se sanitizan.
Los últimos cuatro casos no validan certificados ni temporizadores reales.

Corrección de la preparación anterior: el documento oficial
«Tarea para Gabriel - tienda web y WeTECH Gestion.docx», sección 8, sí documenta
que en 8443 se identifica con `/yo`, que los tokens valen en una sola base y que
`/yo` devuelve `{nombre, permisos, origen, empresa}`. Mi preparación anterior
omitió la ausencia de `/api/estado` en ese puerto. No quitar el control existente
ni falsificar `modo:PRUEBA` para hacer funcionar el CLI.

## Condiciones previas a los comandos WG

Pedir a WG confirmación vigente, por canal de confianza, de:

- CA/huella, origen HTTPS y vínculo con la instancia/base PRUEBA.
- Que el secreto entregado por Vaultwarden corresponde exclusivamente a PRUEBA,
  nombre `tienda-prueba`, permisos catálogo/pedidos y origen tienda; que no autentica
  en REAL. No probar deliberadamente el secreto contra REAL.
- Si en 8443 `/api/estado` sigue ausente y cuál es el mecanismo vigente de identidad.
- `externalId` histórico autorizado en PRUEBA. Confirmar aparte si `/factura`
  admite `caminoViejo`; el documento anterior limita esa ruta a pedidos de API.

La CA autentica al servidor, no por sí sola la base. Un nombre de token mostrado
por el servidor tampoco sustituye el vínculo confirmado por WG. Sin esa
confirmación previa no enviar credenciales. Los comandos siguientes son una
consulta manual independiente con controles adicionales; no un bypass de `run()`.
No permiten escrituras ni acreditan autorización para ellas.

## Comandos WG, preparados y NO ejecutados

Desde la raíz del repositorio, PowerShell y Node 20 o superior. Usar una sesión
privada sin transcripción/captura. Vaciar diagnósticos heredados antes de cargar
el token. El secreto no se pasa por argumentos ni se escribe en archivos.

```powershell
Remove-Item Env:NODE_DEBUG, Env:NODE_DEBUG_NATIVE, Env:NODE_OPTIONS, Env:NODE_TLS_REJECT_UNAUTHORIZED -ErrorAction SilentlyContinue
$env:D0_WG_URL = 'https://192.168.10.50:8443/'
$env:D0_WG_CA_CERT = 'C:\RUTA_PRIVADA\ca-local.crt'
# Cargar D0_WG_TOKEN desde Vaultwarden en la sesión privada.
# No usar un literal del secreto en la consola ni en el historial.
# D0_WG_EXTERNAL_ID: ID autorizado, cargarlo privadamente cuando corresponda.
```

**1 y 2. Verificación de PRUEBA e identidad:** después de la confirmación externa
anterior, `/yo` acredita que ese token exclusivo de PRUEBA es aceptado por la
instancia TLS y devuelve la identidad esperada. No se prueba `/api/estado` de
otro puerto como evidencia de la base del 8443.

Preparar esta consulta limitada una sola vez; asignar la cadena no abre conexiones:

```powershell
$D0Lectura = @'
import { readFileSync } from 'node:fs';
import { getJson, evidence } from './scripts/wg-prueba/d0.mjs';
try {
  const caso = process.argv[2];
  if (!['yo', 'historico', 'factura'].includes(caso)) throw new Error();
  const base = new URL(process.env.D0_WG_URL);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
      !['', '/', '/api/servicio', '/api/servicio/'].includes(base.pathname)) throw new Error();
  const token = process.env.D0_WG_TOKEN;
  const rutaCA = process.env.D0_WG_CA_CERT;
  if (!token || !/^[\x21-\x7e]+$/.test(token) || !rutaCA) throw new Error();
  const id = process.env.D0_WG_EXTERNAL_ID;
  if (caso !== 'yo' && !/^[A-Za-z0-9_-]{1,64}$/.test(id ?? '')) throw new Error();
  const opciones = { ca: readFileSync(rutaCA), token };
  const yo = await getJson(new URL('/api/servicio/yo', base), opciones);
  const identidad = yo.status === 200 && yo.body.nombre === 'tienda-prueba' &&
    yo.body.origen === 'tienda' && Array.isArray(yo.body.permisos) &&
    ['catalogo', 'pedidos'].every(p => yo.body.permisos.includes(p));
  console.log(JSON.stringify({caso:'yo', http:yo.status, identidadPruebaEsperada:identidad}));
  if (!identidad) throw new Error();
  if (caso !== 'yo') {
    const sufijo = caso === 'factura' ? '/factura' : '';
    const r = await getJson(new URL('/api/servicio/pedidos/tienda/' + encodeURIComponent(id) + sufijo, base), opciones);
    console.log(JSON.stringify({caso, ...evidence(r.status, r.body)}));
    if (r.status !== 200) throw new Error();
    if (caso === 'historico' && r.body.caminoViejo !== true) throw new Error();
  }
} catch {
  console.error('D0_LECTURA_BLOQUEADA: revisar HTTP sanitizado, configuración privada, TLS y contrato.');
  process.exitCode = 1;
}
'@

# EJECUCIÓN REAL, sólo después de cumplir las condiciones previas:
$D0Lectura | node --input-type=module - yo
```

Si WG confirma una forma de permisos diferente, se detiene. No adaptar la
validación a ciegas. Estos comandos no muestran `empresa`, nombre real ni cuerpos.

**3. Histórico autorizado:** vuelve a verificar identidad antes de consultar:

```powershell
$D0Lectura | node --input-type=module - historico
```

Esperado: HTTP 200, `historico:true`, `facturaPresente:true`, `saldoPresente:true`.
Verificar factura vigente/saldo con WG de forma privada; presencia/tipo de campos
no demuestra su exactitud. Un 404 no recrea ni modifica nada.

**4. Factura:** está documentada la ruta GET que sigue, devuelve datos, no PDF.
La extensión a históricos antiguos no está confirmada. Usar sólo después de que
WG confirme soporte y autorice ese caso; la factura incluida en el GET histórico
ya sirve para la consulta inicial sin depender de esta ruta:

```powershell
$D0Lectura | node --input-type=module - factura

# Al terminar, incluso si una consulta falló:
Remove-Item Env:D0_WG_TOKEN, Env:D0_WG_EXTERNAL_ID -ErrorAction SilentlyContinue
```

No ejecutar la cancelación histórica: sigue siendo un POST pendiente de permiso.
No hay ninguna instrucción que ejecute esa mutación en este documento.

## Producción: comandos preparados, NO ejecutados

No se conoce el mecanismo real de despliegue. Los ejemplos Docker sólo aplican
si producción usa contenedores. Sustituir nombres de host/base/contenedor por
los confirmados; no adivinarlos. Todos los comandos son de lectura.

### Esquema

Abrir cliente MySQL con usuario de auditoría y contraseña solicitada interactivamente:

```powershell
mysql --host=HOST_CONFIRMADO --user=USUARIO_AUDITOR --password --database=BACK_DB_NAME_CONFIRMADA
```

En el cliente, ejecutar por secciones; no hacer `source` del archivo completo
si todavía no se verificó que existan las tablas. Metadata sin permiso suficiente
significa «sin verificar», no «tabla ausente».

```sql
SELECT DATABASE() AS base_seleccionada, VERSION() AS version_mysql;
SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='erp_outbox';
-- Sólo si existe:
SHOW CREATE TABLE erp_outbox;
SHOW INDEX FROM erp_outbox;
SHOW COLUMNS FROM pedido WHERE Field IN ('erp_camino', 'total');
```

Completar con la metadata de `scripts/wg-prueba/verificar-e1-2c.sql`, comparando
con `migrations/20261207_create_erp_outbox.sql`: columnas, defaults/nulabilidad,
PK/autoincremento, claves únicas, índices, motor y collations. No basta encontrar
la tabla. El resultado acredita compatibilidad del esquema, no fecha ni autor
de aplicación de una migración manual. No imprimir filas ni payloads de pedidos.

### Versión y flags, si usa Docker

Desde PowerShell conectado al daemon autorizado, repetir por cada réplica:

```powershell
$contenedorD0 = 'NOMBRE_CONFIRMADO'
docker inspect --format '{{.State.Running}}' $contenedorD0
$imagenD0 = docker inspect --format '{{.Image}}' $contenedorD0
docker image inspect --format '{{.Id}} {{json .RepoDigests}}' $imagenD0

# Sólo imprime estados de los dos flags, nunca otros valores de entorno:
@'
const keys = ['WG_API_ACTIVA', 'WG_DESPACHO_ACTIVO'];
for (const k of keys) {
  const v = process.env[k];
  console.log(k + '=' + (v === undefined ? 'AUSENTE_SIN_VERIFICAR' :
    String(v).trim().toLowerCase() === 'false' ? 'FALSE_EXPLICITO' : 'NO_DESACTIVADO_EXPLICITAMENTE'));
}
'@ | docker exec -i $contenedorD0 node
```

La revisión OCI puede no existir: el Dockerfile actual no la define. Contrastar
el digest/ID **en ejecución** con el registro/artefacto inmutable de CI que lo
vincule al commit aprobado (base productiva local inspeccionada `12c0864`).
Un tag mutable, una etiqueta sin procedencia o HEAD de un checkout no prueban
versión desplegada. Sin vínculo con el artefacto: «versión sin confirmar».

El `docker exec` consulta el entorno de un proceso nuevo con la configuración
del contenedor: **no lee ConfigService del proceso activo**. Flags ausentes pueden
cargarse desde `.env`; no equivalen a false. Para confirmar desactivación, revisar
privadamente overrides del launcher y configuración efectiva del proceso junto
con el artefacto. No arrancar AppModule ni consultar un supuesto endpoint de
configuración: no existe uno documentado para ello. No usar `env`, `printenv`,
`docker inspect` completo ni `cat .env` porque exponen secretos.

## Criterios para validar D0

1. WG confirma mecanismo vigente de identidad TLS/base/token; resolver el bloqueo
   de `/api/estado` en 8443 sin un interruptor para saltar controles.
2. Endurecer en herramientas aisladas la comprobación de nombre/permisos/origen,
   errores sanitizados distinguibles y estados HTTP de salida; cubrir esas ramas.
3. Cubrir localmente 401 y 403, fallo de CA/hostname/certificado, timeout real,
   bloqueo de diagnósticos y errores del histórico. Los mocks actuales no cubren
   todas esas garantías. No probar tokens incorrectos repetidamente contra WG.
4. Tras autorización de ejecución, `/yo` real confirma identidad, y el histórico
   autorizado devuelve marca, factura y saldo contrastados privadamente. Registrar
   resultados REAL_HTTP separados de MOCK_LOCAL. `/factura` sólo si se confirma
   su contrato histórico; su falta de soporte debe quedar registrada.
5. Registrar esquema y versión/flags por réplica como confirmado o sin verificar,
   sin inventar conclusiones si no hay acceso. Completar bloqueantes D1/D2/D3 y
   responsables en el registro de las 13 pruebas.

D0 de lectura puede cerrarse con la cancelación histórica explícitamente pendiente
de autorización. No afirmar que la prueba 13 pasó ni que D1 está autorizada.

Los comandos Node de lectura de este documento se verificaron en 9 escenarios
locales con transporte simulado: identidad correcta/incorrecta, 401/403, histórico
200/404/500, ausencia de marca histórica y consulta de factura. No se ejecutaron
contra WG. Los comandos MySQL/Docker se revisaron estáticamente; no se ejecutaron
contra ninguna instancia.
