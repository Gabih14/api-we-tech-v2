# V1: contrato de consumidor y sustitucion coordinada - 14/12/2026

Esta seccion describe el codigo local V1. El informe D1 fechado 10/12 que sigue
se conserva como registro historico: sus READ/fallback y comandos de release
no describen la autorizacion actual. No se publico ni se modifico configuracion.

## Contratos y acceso implementados

- POST /vta-cliente/consulta: solamente razonSocial, emailHint y telefonoHint.
  Sin domicilio, pin, enlace ni observaciones. Conserva 10 consultas/minuto/IP,
  validacion de formato y no-store. No autentica al titular del CUIT; nombre y
  existencia siguen siendo observables por la decision comercial existente.
- GET catalogo minorista, facetas, colores y costo: lectura comercial publica.
  GET /stk-item/:id expone solo id/idPadre para el fallback de complementos.
  No se abren CRUD, listados administrativos, fichas completas ni estadisticas.
  Catalogo mayorista y /auth/me conservan Clerk y autorizacion mayorista backend.
- POST /tienda/contexto exige Origin permitido y devuelve csrfToken/expiresAt.
  Cookie firmada __Host-wetech_context, HttpOnly, Secure, SameSite=Lax, host-only,
  path /, vigencia 30 dias. APP_ENV=test usa wetech_context_test sin Secure solo
  para HTTP local. No usar ese perfil en una publicacion accesible externamente.
- POST /pedido y /maps/distance; GET /cupones/:id; POST /cupones/validar requieren
  contexto. Las mutaciones exigen Origin exacto y X-Tienda-CSRF del mismo contexto.
  La cookie no prueba titularidad de CUIT ni permisos administrativos. El consumo
  del cupon queda en el backend; React ya no invoca /cupones/usar.
- GET /pedido/:externalId requiere el contexto que creo ese pedido, con filtro
  simultaneo por external_id y consumidor_hash. Respuesta por allowlist sin
  ficha fiscal, contactos, domicilio, notas internas ni huella de propietario.
  Un ID conocido, READ, una sesion Clerk ajena o cabeceras de rol no lo autorizan.
  La sesion Clerk sigue usandose donde ya corresponde; no se crean roles nuevos.
- Pedidos antiguos con consumidor_hash NULL, otro navegador, cookie eliminada o
  vencida: 404 generico con contexto valido; 401 si falta contexto valido.
  React informa imposibilidad de verificar y pide no repetir el pago. Requieren
  verificacion humana legitima; no se implementa recuperacion por ID/CUIT ni se
  adjudican filas antiguas. Este limite debe aceptarse antes de publicar.
- /pedido/:externalId/erp-historico permanece cerrado: anonimo/API/READ 401;
  credencial dashboard independiente 403 ERR_HISTORICO_DESHABILITADO, sin WG.
- Rutas privadas default/read/dashboard: solo DASHBOARD_API_TOKEN independiente;
  write: WRITE_API_TOKEN; nave: NAVE_WEBHOOK_TOKEN. No hay fallback a API_TOKEN o
  READ_API_TOKEN. Alias de esas credenciales expuestas fallan cerrados. No es una
  nueva identidad administrativa y no habilita el historico.
- React elimina ambos tokens privilegiados. Vite limita envPrefix a variables
  publicables porque Clerk incluye el objeto de entorno; quitar referencias por
  si solo NO eliminaba secretos del bundle. La contrasena visual de checkout
  sigue siendo funcionalidad UI publica, nunca autorizacion del backend.
- No se cambian stock, importes, formatPrice, checkout comercial, transferencias,
  outbox ni contratos WG. Se retiran datos privados de logs y errores de Maps/Nave.

## Preparacion manual antes de cualquier publicacion autorizada

1. Probar ambos repositorios juntos en aislamiento, con WG apagado. No hay
   compatibilidad deliberada con el bundle anterior: sus claves dejan de servir.
2. Revisar y aplicar MANUALMENTE, con autorizacion independiente y destino back
   confirmado, migrations/20261214_pedido_consumidor.sql antes del backend V1.
   Agrega solamente pedido.consumidor_hash CHAR(64) ASCII binario nullable;
   TypeORM synchronize sigue false. No toca ERP ni atribuye pedidos antiguos.
   La propiedad se incluye en el mismo INSERT existente del pedido, no mediante
   una escritura posterior que deje un intervalo sin propietario.
3. Generar en un almacen privado TIENDA_CONTEXTO_SECRET aleatorio de al menos
   32 caracteres ASCII (preferible 32 bytes criptograficos codificados hexadecimal),
   distinto de todos los tokens. No guardarlo en Git ni en Vite. Conservarlo entre
   replicas y reinicios. Sin clave valida, acceso de consumidor responde 503.
   Elegir origen frontend exacto en FRONTEND_URL/ALLOWED_ORIGINS y verificar HTTPS,
   proxy y CORS con credentials; habilitar X-Tienda-CSRF. Sin comodines.
4. El panel y otros consumidores privados necesitan credenciales independientes
   solo servidor; nunca migrar DASHBOARD/WRITE al navegador para sustituir READ.
   Revisar consumidores externos y retirar bundles/caches anteriores en la ventana
   coordinada. Preparar revocacion/rotacion de API/READ expuestos con operadores;
   aqui no se rotaron claves ni se editaron .env. El guard V1 ya deniega esas claves.
5. Publicar juntos backend y React tras autorizacion. Probar en navegador real
   retorno Nave (sin crear pagos reales hasta autorizacion), recarga, cookies,
   compras invitadas y sesion Clerk mayorista. SameSite=Lax requiere API/frontend
   del mismo sitio; si son sitios diferentes, detener publicacion y resolver
   arquitectura de origen/proxy. No cambiarlo automaticamente a SameSite=None.
6. Acordar manejo de callbacks anteriores y de perdida de cookie. No asociar
   identidad Clerk a un CUIT por declaracion del browser. El contexto es estateless:
   revocacion global al sustituir la clave y vencimiento; no hay revocacion individual
   ni historial entre dispositivos. Decidir si el negocio necesita esas funciones.
7. Rollback: conservar la columna nullable. Volver al backend anterior reabre la
   autorizacion vulnerable y NO es un rollback seguro. Preparar correccion hacia
   adelante o cierre temporal de rutas afectadas; no restaurar las claves expuestas
   ni el bundle viejo como bypass. No se ejecutaron migraciones ni despliegues.

## Verificacion local y limites

Backend: suite completa 987 aprobadas y 43 omitidas en 2 suites de integracion
nativa existentes; TypeScript sin errores. Incluye invalidacion de contexto por
sustitucion de clave. HTTP de seguridad usa Nest/guards reales
con repositorio y proveedores simulados, no MySQL ni WG/Clerk/Maps/Nave reales.
Las pruebas de servicio conservan reserva NG por transferencia y no modificacion
de stock al aprobar. Mayorista prueba 401/403/200 con verificador Clerk simulado.
React: 225 aprobadas incluyendo compilacion Vite en memoria con canarios secretos.
TypeScript conserva exactamente los 8 errores previos de HEAD, ninguno nuevo.
No se ejecuta prerender SEO (puede consultar API), ni pagos ni migraciones.
El ensayo HTTPS/cookies, migracion en MySQL descartable y proveedores reales
siguen pendientes; no equivalen a las pruebas locales anteriores.

## Archivos de V1 para revision

Backend:

- `docs/plan-integracion-fullstack-wg.md`
- `docs/seguridad-historicos-d1.md`
- `migrations/20261214_pedido_consumidor.sql`
- `src/app.module.ts`
- `src/colors/colors.controller.ts`
- `src/common/decorators/write-auth-type.spec.ts`
- `src/common/guards/api-token.guard.spec.ts`
- `src/common/guards/api-token.guard.ts`
- `src/common/interceptors/logging.interceptor.ts`
- `src/cupon/cupon.controller.ts`
- `src/development-routes/development-routes.module.spec.ts`
- `src/erp/erp-write-http.spec.ts`
- `src/erp/erp.module.spec.ts`
- `src/erp/ng-release.spec.ts`
- `src/main.ts`
- `src/maps/maps.controller.ts`
- `src/maps/maps.service.spec.ts`
- `src/maps/maps.service.ts`
- `src/pedido/entities/pedido.entity.ts`
- `src/pedido/pedido-consumidor.dto.ts`
- `src/pedido/pedido-historico.controller.spec.ts`
- `src/pedido/pedido.controller.spec.ts`
- `src/pedido/pedido.controller.ts`
- `src/pedido/pedido.service.spec.ts`
- `src/pedido/pedido.service.ts`
- `src/stk-item/stk-item.controller.ts`
- `src/stk-item/stk-item.wg-http.spec.ts`
- `src/tienda/tienda-context.service.ts`
- `src/tienda/tienda-security.spec.ts`
- `src/tienda/tienda.controller.ts`
- `src/tienda/tienda.guard.ts`
- `src/tienda/tienda.module.ts`
- `src/vta_cliente/vta_cliente.consulta.spec.ts`
- `src/vta_cliente/vta_cliente.service.ts`

React (Web-WeTECH):

- `src/components/checkout/Checkout.tsx`
- `src/components/checkout/CheckoutAdress.tsx`
- `src/pages/PaymentCallback.tsx`
- `src/services/api.ts`
- `src/services/fetchProducts.ts`
- `src/utils/consumerRequest.ts`
- `tests/clienteLookup.test.cjs`
- `tests/consumerRequest.test.cjs`
- `tests/publicBuild.test.cjs`
- `tests/shippingQuote.test.cjs`
- `tests/zeroWeightFilaments.test.cjs`
- `vite.config.ts`

---

# Restriccion temporal del historico ERP — 10/12/2026

## Vulnerabilidad comprobada

`GET /pedido/:externalId/erp-historico` aceptaba exclusivamente el Bearer
`READ_API_TOKEN`, mediante `AuthType('read')` y `ApiTokenGuard`. No habia
identificacion del solicitante ni comprobacion de titularidad o permiso
administrativo. Si `VITE_READ_API_TOKEN` contiene ese token, cualquier persona
que lo obtenga del navegador puede usarlo fuera de la web.

Con un identificador de pedido local NG conocido, el servicio consultaba WG y
devolvia estado, referencias/importes de documentos y saldo. La respuesta
limitaba campos, pero seguia exponiendo informacion comercial de otro cliente.
Un pedido inexistente producia una respuesta distinta. No hay evidencia en
esta revision de explotacion real ni se consultaron datos de clientes.

Antes del cambio, una solicitud anonima, token incorrecto o token de otro tipo
recibia 401, salvo que ese otro token coincidiera con READ_API_TOKEN. No era
necesario iniciar sesion ni ser dueno del pedido. Los flags WG apagados no
impedian la consulta explicita a este endpoint.

## Por que se bloquea en lugar de usar dashboard o Clerk

- `ApiTokenGuard` compara secretos compartidos; no establece identidad personal.
- `dashboard` usa `DASHBOARD_API_TOKEN` con fallback a `API_TOKEN`. Cambiar
  solamente el decorador a dashboard no demuestra acceso administrativo fiable.
- `ClerkAuthGuard` verifica sesiones de clientes y guarda `userId/sessionId`.
  No verifica roles ni permisos administrativos. Iniciar sesion no autoriza
  consultar datos financieros de terceros.
- No se encontro una fuente de permisos administrativos verificada en backend.
  `MayoristaGuard` tampoco representa administracion.

## Comportamiento del cambio

Se conserva el guard y la autenticacion READ existentes, pero el handler
rechaza incondicionalmente con 403 y este cuerpo:

```json
{
  "code": "ERR_HISTORICO_DESHABILITADO",
  "message": "La consulta de historicos esta temporalmente deshabilitada."
}
```

No recibe el identificador ni tiene dependencia del servicio historico. No
consulta back, no llama WG ni permite distinguir si existe el pedido.
Sin READ valido sigue correspondiendo 401. Los limites globales de solicitudes
siguen vigentes y pueden producir 429. No existe acceso autorizado exitoso en
esta fase, ni siquiera para quien posea un token dashboard. No se agregan
roles, secretos, flags ni excepciones de desarrollo.

El servicio interno y sus contratos permanecen intactos y con sus pruebas.
El GET habitual `/pedido/:externalId` y los demas endpoints mantienen sus
controles y comportamiento; este cambio no certifica su autorizacion por
titularidad, que queda fuera de su alcance.

## Habilitacion posterior (requiere un cambio revisado)

1. Identificar con el responsable del panel la fuente de identidad administrativa
   y permisos que el backend pueda verificar. No aceptar roles enviados por el
   navegador, cabeceras arbitrarias o un JWT simplemente decodificado.
2. Si se adopta Clerk, reutilizar la verificacion de sesion existente y agregar
   comprobacion de permisos desde una fuente administrativa confiable. Una
   sesion de cliente o estado mayorista nunca basta.
3. Aplicar autenticacion y autorizacion administrativa antes de buscar el pedido
   o consultar WG. Reemplazar el bloqueo por esa comprobacion y la delegacion
   al servicio; resolver expresamente la interaccion con ApiTokenGuard, sin
   exigir exponer un secreto compartido al navegador ni relajar otras rutas.
4. Probar administrador autorizado (200), sesion valida sin permiso (403),
   anonimo/token invalido (401), READ publico denegado, permisos revocados y
   ausencia de consultas back/WG en todos los casos denegados.
5. Mantener el control de pedido local NG y la consulta de solo lectura. No
   crear acceso de cliente a este endpoint administrativo por conocer un ID.

No se habilita mediante cambiar una variable o volver a `AuthType('read')`.

## Pruebas locales y limites

`pedido-historico.controller.spec.ts` usa HTTP Nest y el ApiTokenGuard real,
con valores sinteticos y servicio espia: READ publico, tokens general/dashboard/
escritura/NAVE, credencial de cliente no admitida, anonimo, formato invalido,
IDs propio/ajeno/inexistente y cabeceras de rol falsas. Ninguna identidad Clerk
real ni permisos administrativos se simulan como autorizados.

`ng-release.spec.ts` verifica el bloqueo con los seis flags apagados y conserva
el acceso permitido al GET habitual con READ. Las pruebas del servicio verifican
su consulta interna sin cambios. No se accede a bases, Clerk, NAVE ni WG.

## Revision y despliegue manual independiente

Incluir exclusivamente estos archivos sobre `aba393e`:

- `src/pedido/pedido-historico.controller.ts`
- `src/pedido/pedido-historico.controller.spec.ts`
- `src/erp/ng-release.spec.ts`
- `docs/erp-e1-2d1.md`
- `docs/seguridad-historicos-d1.md`

No incluir los cambios locales D2, sus contratos, proyeccion o migraciones.
No requiere migraciones, variables nuevas, frontend ni activacion WG.

Validacion local ejecutada el 10/12/2026: **61 pruebas aprobadas en 6 suites**,
incluyendo 12 pruebas nuevas del controlador y la regresion NG actualizada.
`pnpm exec tsc --noEmit --incremental false` y `git diff --check` tambien
pasaron. La preparacion del release agrega la suite completa sobre el arbol
local y sobre una exportacion limpia del commit; los resultados definitivos y
checksums se entregan junto al paquete. No se valida el servidor desplegado.

Comando de pruebas:

```text
pnpm exec jest --runInBand --runTestsByPath src/pedido/pedido-historico.controller.spec.ts src/pedido/pedido-historico.service.spec.ts src/erp/ng-release.spec.ts src/common/guards/api-token.guard.spec.ts src/common/decorators/write-auth-type.spec.ts src/auth/clerk-auth.guard.spec.ts
```

Despues del despliegue manual autorizado, comprobar 401 sin credencial y 403
con READ usando un identificador sintetico. No incluir tokens en argumentos,
historial de comandos, capturas o logs. No se hicieron esas comprobaciones
externas durante esta implementacion.

No se encontraron consumidores de `erp-historico` en Web-WeTECH ni scripts del
repositorio. Cualquier consumidor externo no inventariado que esperase 200
dejara de funcionar hasta disponer de autorizacion administrativa real.
## Artefacto independiente y version publicada

El artefacto fuente es `api-we-tech-v2-historico-<SHA_COMPLETO>.zip`, exportado
mediante `git archive` del commit de seguridad, cuyo padre es `aba393e`.
Su SHA-256 y el identificador completo del commit se registran en el manifiesto
adjunto, fuera del commit para evitar una referencia circular. No contiene
archivos sin seguimiento, `.env`, certificados privados, `node_modules`, `dist`
previo ni los cambios locales de D2. Incluye los archivos historicos del
repositorio, entre ellos SQL ya existente: su presencia NO autoriza ejecutarlo.

No construir desde el directorio de desarrollo sucio ni copiar su `dist`.
Construir el backend completo desde la exportacion limpia. No es necesario
desplegar frontend ni sustituir archivos individuales de un `dist` antiguo.

### Despliegue manual (no ejecutado)

1. Conservar el identificador/imagen anterior y verificar que el servidor parte
   de E1-2C + D1 (`aba393e`) con su esquema ya aplicado. No ejecutar SQL,
   modificar configuracion ni habilitar WG para este parche.
2. Comparar el SHA-256 del ZIP recibido con el manifiesto:
   `Get-FileHash -LiteralPath <ZIP> -Algorithm SHA256` en PowerShell o
   `sha256sum <ZIP>` en Linux. Extraerlo en un directorio nuevo y vacio.
3. Desde esa exportacion, construir con el Dockerfile existente. Sustituir
   `<SHA_COMPLETO>` por el valor del manifiesto:

   ```text
   docker build --label org.opencontainers.image.revision=<SHA_COMPLETO> -t wetech-api:historico-<SHA_COMPLETO> .
   docker image inspect wetech-api:historico-<SHA_COMPLETO> --format '{{.Id}}'
   docker image inspect wetech-api:historico-<SHA_COMPLETO> --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}'
   ```

   El Dockerfile instala con lockfile y compila; el arranque sigue siendo
   `pnpm run start:prod` (`node dist/src/main.js`). No usar `docker compose up`
   de este repositorio para desplegar el parche: el compose local define MySQL,
   no el despliegue del backend.
4. Antes de iniciar la imagen, verificar el bloqueo compilado sin levantar la
   aplicacion, conectarse a bases ni ejecutar tareas:

   ```text
   docker run --rm --network none --entrypoint node wetech-api:historico-<SHA_COMPLETO> -e "const fs=require('node:fs');const s=fs.readFileSync('/app/dist/src/pedido/pedido-historico.controller.js','utf8');if(!s.includes('ERR_HISTORICO_DESHABILITADO')||s.includes('this.historicos.consultar'))process.exit(1);console.log('Bloqueo historico presente')"
   ```

5. Con el procedimiento habitual del servidor, reemplazar exclusivamente la
   imagen del backend por esa imagen exacta, conservando secretos, conexiones,
   volumenes y flags actuales. Drenar y reemplazar todas las instancias antiguas
   segun el mecanismo operativo existente. No dejar replicas vulnerables.

### Verificacion posterior (solo solicitudes GET)

- Comprobar que la imagen de cada contenedor en ejecucion coincide con el ID
  construido: `docker inspect <CONTENEDOR_BACKEND> --format '{{.Image}}'`.
  Conservar junto al release el ID de imagen y su etiqueta de revision. Un
  checkout Git o el nombre de una etiqueta por si solos no prueban que el
  proceso en ejecucion use esa version.
- Usar un identificador sintetico, por ejemplo
  `/pedido/test-security-smoke/erp-historico`, con el prefijo publico habitual.
  Sin Authorization debe responder 401. Con READ valido, 403 y
  `ERR_HISTORICO_DESHABILITADO`; repetir con otro ID sintetico da el mismo cuerpo.
  Un 404 generico del proxy no demuestra que se haya desplegado el parche.
- Cargar READ desde el almacen privado mediante el cliente seguro habitual;
  no escribirlo en argumentos de shell, historial, capturas o logs. No hace
  falta usar numeros de pedidos reales para esta comprobacion.
- Verificar el catalogo mediante GET y las metricas de salud habituales. No
  crear pedidos, invocar pagos o habilitar WG como parte de este smoke test.
- La suite local cubre la regresion del GET habitual y NG; estas comprobaciones
  de produccion no sustituyen las pruebas locales ni demuestran titularidad en
  los demas endpoints.

### Rollback conservando el cierre de seguridad

El esquema y la configuracion no cambian: no hay rollback de base o variables.
Si falla la nueva version, mantener el backend corregido mientras se investiga
cuando sea posible. Si es imprescindible volver a la imagen `aba393e`, primero
bloquear este endpoint en el proxy/router existente para todas las replicas y
verificar que ninguna variante de su ruta publica llega al backend. Luego
restaurar la imagen anterior mediante el procedimiento habitual y repetir la
comprobacion de acceso denegado y catalogo. El estado/cuerpo puede ser el del
proxy, por lo que ya no demuestra el handler corregido.

Si no se puede garantizar ese bloqueo externo, no realizar un rollback que
publique de nuevo la ruta vulnerable. Un `git revert` o volver simplemente a la
imagen anterior reabre la vulnerabilidad. No se ejecuta ningun rollback aqui.
