> V2 (14/12): el lector WG ya no depende de metadatos NG. Procedimiento y contrato
> vigentes: [catalogo-wg-v2.md](catalogo-wg-v2.md). Las instrucciones de exportacion
> o ensamblado hibrido anteriores son historicas; no autorizan extraer NG.

# Selección de cohorte: GET minorista WG PRUEBA

> Confirmación 12/12/2026: autorizada lectura completa MINORISTA paginada; `tienda-prueba` existe
> sólo en PRUEBA, renovada diariamente a las 07:30. Máximo 500 ítems por página; mantener 200 es válido.
> Conservar controles TLS/identidad, cuota y evidencia privada. Elegir cohorte no autoriza extraer NG:
> primero comprobar metadatos WG. Ver [plan actualizado](plan-migracion-wg-20261212.md).

11/12/2026. **Procedimiento preparado, no ejecutado.** No hay candidatos reales
obtenidos en este turno ni consultas NG. La entrega es el comando de lectura y la
[plantilla de aprobación](cohorte-wg-aprobacion.example.md). No implica catálogo aprobado.

## 1. Preparación mínima, sin arrancar el backend

Ejecutar manualmente en el servidor autorizado 192.168.10.100, en un contenedor
Node 20 temporal. No necesita MySQL, Clerk, React, imagen del backend ni flags WG.
No arrancar serve.cjs ni verify.cjs: dependen de la instancia integrada, que aún
no tiene metadatos de la cohorte. No usar backend_prod ni su red/credenciales.

Requisitos existentes de la guía de validación:

- Salida aprobada a https://192.168.10.50:8443 desde Docker bridge; no usar la red
  MySQL interna como salida, host networking ni red productiva como atajo.
- Directorio privado `/srv/wetech-catalogo-prueba/private` con `wg-token.txt`,
  `ca-local.crt` y `confirmacion.json`, sin secretos en Git ni argumentos. Token
  exclusivamente tienda-prueba, con permiso catalogo y origen confirmado por WG.
- Confirmación de Federico vigente, caducidad máxima siete días y anterior al corte
  del 01/01/2027; mantener el formato de confirmacion.example.json existente. Se
  reutiliza su comprobación de vigencia/PRUEBA, no sus campos de bases para autorizar
  conexiones: aquí no se conecta a ninguna base ni se comprueban esas identidades.
- Copia local de `scripts/wg-catalogo-prueba/safety.cjs` disponible en el path de
  build indicado abajo. Sólo se importan controles puros; no carga AppModule.
- Imagen node:20-alpine ya disponible y autorizada. --pull=never falla si falta;
  no instalar herramientas ni descargar imágenes automáticamente para este paso.

Crear un directorio NUEVO privado para esta corrida; sustituir el nombre si ya existe:

```sh
mkdir -m 700 /srv/wetech-catalogo-prueba/cohorte-primera
```

## 2. Consulta completa, exclusivamente GET y lista MINORISTA

Desde shell POSIX del servidor, después de verificar los requisitos anteriores:

```sh
docker run --rm -i --pull=never --network=bridge --read-only --tmpfs /tmp \
  --cpus=1 --memory=256m --cap-drop=ALL --security-opt=no-new-privileges \
  --mount type=bind,src=/srv/wetech-catalogo-prueba/private/wg-token.txt,dst=/run/private/wg-token.txt,readonly \
  --mount type=bind,src=/srv/wetech-catalogo-prueba/private/ca-local.crt,dst=/run/private/ca-local.crt,readonly \
  --mount type=bind,src=/srv/wetech-catalogo-prueba/private/confirmacion.json,dst=/run/private/confirmacion.json,readonly \
  --mount type=bind,src=/srv/wetech-catalogo-prueba/build/scripts/wg-catalogo-prueba/safety.cjs,dst=/tools/safety.cjs,readonly \
  --mount type=bind,src=/srv/wetech-catalogo-prueba/cohorte-primera,dst=/evidence \
  node:20-alpine node <<'NODE'
const fs = require('node:fs'), https = require('node:https');
const { createHash } = require('node:crypto');
const s = require('/tools/safety.cjs');
const env = { CATALOGO_CONFIRMACION_FILE: '/run/private/confirmacion.json',
  WG_API_TOKEN_FILE: '/run/private/wg-token.txt' };
const origin = 'https://192.168.10.50:8443';
(async () => {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      fs.existsSync('/evidence/candidatos.json')) throw Error('Configuracion no conforme');
  const confirmation = s.readAttestation(env);
  const ca = fs.readFileSync('/run/private/ca-local.crt');
  const token = s.readSecret(env, 'WG_API_TOKEN');
  const startedAt = new Date().toISOString(); let gets = 0;
  const get = async route => {
    const url = new URL(route, origin);
    if (url.origin !== origin || !['/api/servicio/yo','/api/servicio/items'].includes(url.pathname) ||
        ++gets > 51) throw Error('Fuera de alcance');
    s.assertAttestation(confirmation, Date.now());
    await new Promise(resolve => setTimeout(resolve, 200));
    s.assertAttestation(confirmation, Date.now());
    return new Promise((resolve, reject) => {
      const req = https.request(url, { method: 'GET', ca, rejectUnauthorized: true,
        headers: { 'X-Wetech-Service-Token': token } }, res => {
        if (res.statusCode !== 200) { res.destroy(); reject(Error('HTTP no esperado')); return; }
        const chunks = []; let size = 0;
        res.on('data', chunk => {
          size += chunk.length;
          if (size > 16 * 1024 * 1024) res.destroy(Error('Limite'));
          else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
            if (body.includes(token)) throw Error('Contenido no publicable');
            resolve(JSON.parse(body));
          } catch { reject(Error('Contenido invalido')); }
        });
      });
      req.setTimeout(5000, () => req.destroy(Error('Timeout')));
      req.on('error', reject); req.end();
    });
  };
  s.assertWho(await get('/api/servicio/yo'));
  const candidates = [], ids = new Set(); let total, pages = 0, complete = false;
  for (let page = 1; page <= 50; page++) {
    const body = await get(`/api/servicio/items?lista=MINORISTA&pagina=${page}&porPagina=200`);
    if (!body || !Number.isSafeInteger(body.total) || body.total < 0 || body.total > 10000 ||
        body.pagina !== page || body.porPagina !== 200 || !Array.isArray(body.items) ||
        body.items.length > 200 || (total !== undefined && total !== body.total)) throw Error('Paginacion');
    total = body.total; pages++;
    for (const item of body.items) {
      if (!item || typeof item.id !== 'string' || !item.id.trim() || item.id !== item.id.trim() ||
          item.id.length > 256 || ids.has(item.id) || typeof item.visible !== 'boolean' ||
          typeof item.esPadre !== 'boolean' || typeof item.discontinuado !== 'boolean' ||
          !(item.padre === null || (typeof item.padre === 'string' && item.padre.trim())) ||
          !(item.descripcion == null || typeof item.descripcion === 'string') ||
          !((typeof item.disponibleWeb === 'number' && Number.isFinite(item.disponibleWeb) &&
              item.disponibleWeb >= 0 && item.disponibleWeb <= Number.MAX_SAFE_INTEGER) ||
            (typeof item.disponibleWeb === 'string' && /^\d+(?:\.\d{1,6})?$/.test(item.disponibleWeb) &&
              Number(item.disponibleWeb) <= Number.MAX_SAFE_INTEGER))) throw Error('Item invalido');
      const price = item.precios?.MINORISTA;
      if (price != null && (typeof price.precio !== 'string' ||
          !/^(?:0|[1-9]\d{0,29})(?:\.\d{1,4})?$/.test(price.precio) ||
          typeof price.moneda !== 'string' || !price.moneda.trim())) throw Error('Precio invalido');
      ids.add(item.id);
      candidates.push({ sku: item.id, nombreWG: item.descripcion ?? null,
        padreWG: item.padre, esPadreWG: item.esPadre, visibleWG: item.visible,
        discontinuadoWG: item.discontinuado, disponibleWebWG: item.disponibleWeb,
        precioMinoristaWG: price == null ? null : { precio: price.precio, moneda: price.moneda },
        compatibleConPack: /^[A-Za-z0-9._:/-]{1,20}$/.test(item.id),
        familiaNG: null, pesoNetoNG: null, materialNG: null, coloresNG: null,
        estadoMetadatosNG: 'PENDIENTE_NG', aprobacion: 'PENDIENTE' });
    }
    if (candidates.length === total) { complete = true; break; }
    if (candidates.length > total || body.items.length < 200) throw Error('Lectura incompleta');
  }
  if (!complete) throw Error('Limite de paginas');
  const report = { source: 'WG_PRUEBA_GET_MINORISTA', startedAt, finishedAt: new Date().toISOString(),
    identityVerified: true, completePagination: true, pages, gets, total,
    state: 'PENDIENTE_SELECCION_Y_NG', candidates };
  const text = JSON.stringify(report, null, 2);
  if (text.includes(token)) throw Error('No publicable');
  fs.writeFileSync('/evidence/candidatos.json', text, { flag: 'wx', mode: 0o600 });
  const hash = createHash('sha256').update(text).digest('hex');
  fs.writeFileSync('/evidence/candidatos.sha256', hash + '  candidatos.json\n', { flag: 'wx', mode: 0o600 });
  console.log(`Lectura completa: ${total} items, ${pages} paginas. Archivos privados preparados; no implica aprobacion.`);
})().catch(() => {
  console.error('Lectura WG incompleta: revisar acceso, confirmacion, TLS, HTTP o contrato. Sin reintentos automaticos.');
  process.exitCode = 1;
});
NODE
```

Usa exactamente `/api/servicio/items?lista=MINORISTA&pagina=N&porPagina=200`, sin
`desde`, filtros de visible ni parámetros inventados para incluir ocultos. Máximo
51 GET por corrida (yo + 50 páginas), pausa 200 ms y sin paralelismo/reintentos.
No sigue redirecciones. Se detiene ante 401/403/429/503, timeout, TLS o contrato
inválidos; no imprime cuerpos ni encabezados. No provoca errores para probar límites.
Coordinar con otros consumidores los límites reales de WG antes de ejecutarlo.

El hash corresponde al JSON comercial proyectado, no a cuerpos completos de WG.
Se guarda sólo la lista permitida de campos, con precios textuales y disponibilidad
en su representación recibida. No se interpretan campos WG no confirmados. Los
archivos siguen siendo privados; revisar nombres comerciales antes de compartir.
Si falla la corrida, no usar archivos parciales ni sobrescribirlos: revisar y usar
otro directorio nuevo. El comando sólo fue preparado; no se obtuvieron resultados reales.

Comprobar localmente en el servidor, sin volver a llamar WG:

```sh
cd /srv/wetech-catalogo-prueba/cohorte-primera
sha256sum -c candidatos.sha256
```

## 3. Selección humana, sin suponer datos faltantes

Revisar candidatos.json en un editor local privado, sin subirlo ni imprimir cuerpos
en logs. Seleccionar 8–10 SKU distintos con la plantilla. Identificar primero por
WG: dos variantes con mismo padre, su padre si aparece, vendible sin padre, visible
con disponibleWeb exactamente cero y no visible. Registrar discontinuado por
separado: no equivale a no visible ni a stock cero.

Material/peso/familia/multicolor no están confirmados como campos del contrato WG
que consume el backend: quedan PENDIENTE_NG. No deducirlos del SKU ni de la descripción.
Elegir candidatos provisionales y confirmar esos casos en la etapa de metadatos;
si no cubren el caso, revisar selección, sin cambiar datos en WG o NG.

El padre puede estar oculto/no vendible y no necesita precio positivo. Para variantes
publicables verificar precio minorista positivo, moneda esperada, visible=true,
esPadre=false y discontinuado=false. No convertir importes a number ni redondearlos.
Un item incompatibleConPack=false requiere revisión: no renombrar/truncar su SKU.

Si no aparecen padres/no visibles/multicolor, registrar NO_OBSERVADO y confirmar
con Federico si la lista los incluye y qué consulta GET documentada corresponde.
La ausencia en esta lectura no demuestra inexistencia. No inventar filtros ni IDs.

Paginación completa y total estable no son un snapshot. Registrar hora; si hay
cambios, aprobar una ventana de observación o repetir todo el comando en otro
directorio, conservando ambos hashes. Comparar los SKU elegidos y sus padres,
flags, disponibleWeb, precio y moneda entre corridas. Una igualdad observada no
garantiza disponibilidad futura. No comparar stock WG con existencias NG como sustituto.

## 4. Etapa NG posterior, preparada pero NO ejecutada

Antes de exportar hace falta autorización para revisar metadatos comerciales de
los candidatos. Mantener exportApproved=false y las revisiones de importación
sin aprobar. Usar cuenta propia SELECT; ninguna conexión desde este comando WG.

Al aprobar los IDs provisionales, preparar SELECT acotados por PK, sin foto/icono,
notas, presentación, precios, existencias ni tablas personales:

| Consulta posterior | Tablas/columnas y relaciones |
|---|---|
| Identidad/familia/padres | stk_item: id, descripción, grupo/subgrupo, familia, id_padre, is_padre, visible; stk_familia por familia=id; traer padres inmediatos y contrastar padreWG sin remapear |
| Atributos propios/heredados | stk_atributo_nodo por arbol en SKU/padres; atributo y atributo_padre→stk_atributo.id; conservar camino, clase, nombre, grupo_atributo/subgrupo_atributo, color, orden |
| Integridad de árboles | El origen declara nodo.arbol→stk_atributo_arbol.id; comprobar referencias de esos árboles y la correspondencia usada por el catálogo, sin asumir que cualquier árbol pertenece a un item |
| Peso | Clase exacta Peso Neto, texto/unidad originales, propio o heredado; NULL/no aplicable/ilegible se revisan, no se rellenan con cero |
| Identidad/variantes | Marca, Material, Línea, Origen; diferencias que forman dimensiones; no omitir clases por elegir sólo las más conocidas |
| Facetas | Colores, Grupo Web, Sub-línea, Nivel de Dificultad, Apto Alimentos y los grupos/subgrupos de Material utilizados realmente |
| Multicolor | stk_atributo_color_hex por atributo_id de Colores; preservar hex y orden, ambos UNIQUE; varios hex se confirman aquí, no en el nombre del item |
| Extras back opcionales | colors.stk_atributo_id→atributo ERP lógico, color_group_id→color_groups.id; active/franja_horizontal/grupo. Requiere autorización back separada; no inferir franja desde varios hex |

Revisar primero el plan de las consultas acotadas, sin escaneos globales. Registrar
los textos/IDs exactos y clases aprobadas privadamente y completar familia/peso en
la plantilla con origen de la evidencia. Esto es revisión de candidatos, no una
autorización para ejecutar los exportadores ni guardar un dump comercial.

Después, y sólo con autorización separada de exportación NG, conservar el recorrido
existente prepare→exportación aprobada→review→aprobación de hashes→compile. Exigir
los 97 tests y correcciones vigentes, conversión latin1→utf8mb4, UNIQUE/PK, conteos,
marca final, ventanas estables/snapshot documentado y controles de destino. El hash
WG no sustituye policySha256/erpSha256/backSha256 ni aprueba la carga MySQL.

No se modifica el formato visual de precios, checkout, bases o flags. La selección
queda aprobada sólo por decisión humana y evidencia real; por ahora todas sus filas
están pendientes.
