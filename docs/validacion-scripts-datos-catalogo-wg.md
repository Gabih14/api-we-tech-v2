# Resultado de validación de herramientas de datos del catálogo

**Actualización vigente:** [97 pruebas tras las correcciones y la comparación del
dump NG real](revalidacion-unique-catalogo-wg.md). El resto de este documento registra
la ronda anterior de 77 pruebas, conservada como antecedente.

11/12/2026. **77 pruebas aprobadas, 0 fallos, 0 omitidas en la ronda final.**
Herramientas validadas con datos ficticios en motores MySQL reales descartables.
Esto no aprueba el catálogo real ni autoriza consultas/exportaciones productivas.

## Aislamiento y evidencia

Docker Desktop local estaba detenido. Se descargó por HTTPS el ZIP oficial
`https://cdn.mysql.com/Downloads/MySQL-8.0/mysql-8.0.46-winx64.zip` y se usó el binario
8.0.46 portable en TEMP, sin instalar ni registrar un servicio. SHA256 del mysqld.exe
usado: `47ffd2c32f36e5cb79f78bed0ff5272d7559c383f88c43c753470d5a5dfbe8a0`.
La huella registra el binario usado; no es una validación independiente de firma.
También se lanzó el binario instalado 8.0.43 con OTRO datadir temporal para probar
rechazo de versión, sin iniciar ni modificar un servicio existente.

Cada motor fue creado por el arnés con `--no-defaults`, datadir temporal nuevo,
puerto dinámico exclusivo en `127.0.0.1`, mysqlx/binlog/local-infile desactivados y
secure_file_priv=NULL. Cliente TCP exige TLS; el certificado autogenerado del motor
ficticio usa SSL REQUIRED, no validación de CA externa. La identidad se comprueba por
UUID de ese hijo. Esa configuración de laboratorio no configura WG ni TLS de la
instancia final. No acepta host/puerto/URL externos como parámetros del test.

En Windows se usa `--no-monitor` y se verifica que el PID del motor real coincida
con el hijo creado. También se prueba un fallo deliberado de readiness para asegurar
apagado y espera del hijo. Se comprobó al terminar mediante inventario de procesos
filtrado por datadir temporal que quedaron **cero motores de laboratorio activos**.

El administrador sin contraseña pertenece sólo al datadir ficticio inicializado
con initialize-insecure. Las cuentas lectoras recibieron claves aleatorias de
prueba por stdin y perfiles temporales, sin claves en argv ni Git. Se excluyó el
login-file del usuario del cliente de laboratorio. Los hijos se apagaron y su
terminación se comprobó. Binarios, datadir y logs ficticios quedaron en TEMP para
inspección; no hay motor de laboratorio pendiente de ejecución.

No se conectó a 192.168.10.7, 192.168.10.191 ni 192.168.10.100. No se modificó el
contenedor preparado por Gabriel, backend_prod, variables productivas ni WG.
No se ejecutó el backend completo ni una consulta real a WG. Sin commits/push/deploy.

## Pruebas ejecutadas

| Grupo | Resultado | Qué demuestra |
|---|---|---|
| pack.test.cjs | 40/40 | Lista de tablas/columnas, políticas, aprobaciones, hashes, imágenes, corrupción y cierre completo del TSV |
| safety.test.cjs | 8/8 | Regresiones del arnés, flags/identidades, bloqueo HTTP/POST y permisos con escapes exactos |
| mysql.integration.test.cjs | 29/29 reportados por node:test | 28 escenarios ejecutables y su agrupador; MySQL 8.0.46 real y rechazo real de 8.0.43 |

La ronda final tardó aproximadamente 33 segundos. El contador 77 incluye el
agrupador de integración que node:test cuenta como prueba; no son 77 escenarios SQL.

Casos comprobados:

- DDL crea exactamente doce tablas InnoDB en las dos bases vacías.
- DDL rechaza base incorrecta, hostname distinto, UUID erróneo/ausente y presencia
  de un esquema productivo FICTICIO en el motor descartable; sin crear tablas destino.
- Guards de carga, validación y concesiones rechazan base/UUID/hostname incorrectos.
  Los cuatro SQL rechazan realmente 8.0.43: no se simuló VERSION() para este resultado.
- Guard rechaza tabla extra, vista en lugar de tabla, motor MyISAM, trigger,
  procedimiento, evento futuro y FK entre schemas. El evento de laboratorio no se ejecutó.
- Exportación simulada ejecutada por cuenta SELECT sobre fuentes enteramente
  ficticias dentro del motor descartable. Generador/SELECT/parser/compilador/carga
  completaron el recorrido. El origen ficticio usa nombres mdz3dstore/we_tech_back;
  eso no es una conexión a los servidores productivos. Se eliminaron esas fuentes
  ficticias antes de comprobar/cargar el destino test.
- Se excluye un SKU ficticio ajeno a la cohorte y se bloquea una identidad de fuente
  incorrecta antes de emitir datos comerciales.
- Carga de 20 filas: una familia, tres items (padre + dos SKU), cinco atributos,
  cinco nodos, tres hex, un grupo y dos puentes. Peso de 1 kg heredado del padre,
  dos colores, uno multicolor, franja, imagen HTTPS aprobada; NULL/vacío distintos,
  BIT/TINYINT, ñ/acentos y familias preservados. SQL de integridad devuelve cero errores.
- Un duplicado exacto falla offline; una colisión `FIL`/`fil` falla en el UNIQUE
  del motor y revierte la transacción. FK real impide familia inexistente.
- Segunda carga y una fila previa sólo en back bloquean sin borrar ni duplicar.
  Un fallo SQL antes de COMMIT revierte ambas bases. SQL truncado sin COMMIT tampoco
  persiste datos, aunque mysql puede devolver exit 0 en ese caso.
- El compilador rechaza clientes, pedido, pago, usuario, sesiones y erp_outbox,
  columnas adicionales, política desconocida y SKU fuera de la cohorte.
- Rechaza HEX/UTF8 inválidos, JSON roto, archivos >32 MiB, conteos incorrectos,
  falta de tabla completa, falta de cierre, warnings, datos tras el cierre y hashes
  incorrectos/cambios posteriores a la aprobación. No imprime contenido en errores.
- Rechaza huérfanos, flags inválidos, enteros fuera de rango, longitudes incorrectas,
  imágenes con token/host no aprobado y referencias de colores duplicadas/faltantes.
- Cuentas lectoras reales pueden SELECT en su base; reciben errores de permisos
  ante INSERT, UPDATE, DELETE, CREATE TABLE, lectura de mysql.user y lectura de la
  otra base. Tampoco acceden a mdz3dstoreXtest: `_` escapado no amplía el alcance.
- SHOW GRANTS real con escapes pasa el preflight corregido. Se rechazan wildcard
  Host `%`, cuenta con UPDATE previo y reutilización de cuentas ya privilegiadas.

Las primeras rondas incluyeron fallos del arnés al autenticar caching_sha2_password
sin TLS y al probar una opción no admitida por mysql.exe. Además, el monitor Windows
había dejado dos motores ficticios activos al matar sólo su supervisor durante un
fallo de readiness. Se identificaron por datadir TEMP, se verificó @@datadir por
loopback y se apagaron con SHUTDOWN. Se corrigió el arnés para usar no-monitor,
comprobar PID real y esperar su terminación incluso al fallar el arranque.
También exige TLS y excluye el login-file por entorno del proceso. La ronda final
citada utiliza ese arnés corregido; esos fallos no se cuentan como aprobaciones.

## Correcciones de herramientas

1. **Exportación incompleta aceptable anteriormente:** pack ahora exige marca
   `__count__` por cada tabla (incluidas vacías), conteos consistentes y `__end__`
   final. Bloquea filas posteriores y datos antes de validar identidad/guard.
   Hay que regenerar SELECT/TSV con esta versión; los TSV previos se rechazan.
2. **Tipos permisivos de política:** exige SKU e IDs de color textuales y listas
   de clases/IDs sin duplicados. No permite coerción accidental desde números.
3. **Scope GRANT escapado incompatible con preflight:** safety.cjs compara con el
   patrón escapado exacto esperado, sin eliminar escapes de forma general. Rechaza
   nombres con `_`/`%` sin escapar. No cambia guards productivos, roles ni autenticación.
4. Se añadieron fixtures y suites reproducibles. Los SQL existentes no necesitaron
   correcciones funcionales en esta ronda: DDL, guards, validación y GRANT funcionaron
   en 8.0.46. Sólo se actualizaron sus comentarios de estado.

## Reproducir sin tocar servidores existentes

Desde la raíz del repo, sin .env ni credenciales reales:

```powershell
# Ajustar sólo rutas de BINARIOS, nunca un datadir/servidor existente.
$env:WG_TEST_MYSQL_HOME = Join-Path $env:TEMP 'wetech-wg-catalogo-8046\engine\mysql-8.0.46-winx64'
$env:WG_TEST_MYSQL_OLD_HOME = 'C:\Program Files\MySQL\MySQL Server 8.0'
node --test scripts/wg-catalogo-datos/mysql.integration.test.cjs scripts/wg-catalogo-datos/pack.test.cjs scripts/wg-catalogo-prueba/safety.test.cjs
```

El primer directorio debe contener 8.0.46 y el segundo 8.0.43; el test verifica
versiones antes de inicializar. Si faltan binarios, falla: no sustituye por otro
servidor ni omite silenciosamente integración. También puede ejecutarse sólo offline:

```sh
node --test scripts/wg-catalogo-datos/pack.test.cjs scripts/wg-catalogo-prueba/safety.test.cjs
```

Linux: proporcionar los directorios raíz de distribuciones compatibles mediante
las mismas variables, con bin/mysqld y bin/mysql. Esa ejecución Linux/Alpine no se
realizó en este turno; el motor validado es MySQL 8.0.46 para Windows.

## Procedimiento operativo posterior y puntos de parada

Los comandos completos están en [preparación de datos](preparacion-datos-catalogo-wg.md),
secciones 4–6. Mantener este orden:

1. Aprobar cohorte de 1–50 SKU, clases, textos comerciales e imágenes públicas.
   Elegir si se necesitan multihex/puentes: sin puentes no se consulta back productivo.
2. Con autorización separada, identificar origen y revisar metadatos/índices/TLS
   mediante cuenta SELECT. Registrar hostname/server_id/version en política privada.
   **Todavía no autorizado ni ejecutado.** No copiar credenciales de producción.
3. Ejecutar `pack.cjs prepare` offline; revisar SELECT generados. Exportar ERP y,
   sólo si fue aprobado, back con los clientes/perfiles privados y comandos de la guía.
   Detener ante error, advertencia o identidad distinta. Sin dumps, locks explícitos
   ni DDL/DML sobre fuentes. Acordar antes ventana por riesgo de lectura MyISAM.
4. Ejecutar `review`; revisar datos decodificados privadamente y aprobar hashes
   exactos antes de `compile`. No agregar tablas/columnas ni editar el SQL generado.
5. En Alpine, identificar el MySQL preparado por socket dentro de su contenedor;
   comprobar UUID/hostname/8.0.46 y ausencia de schemas productivos. Fijar esos valores
   en cada init-command y exigir bases vacías. Esto requerirá autorización de escritura test.
6. Ejecutar `10_schema.sql` una vez. Si falla, detenerse: DDL parcial persiste y
   NO debe reintentarse con IF NOT EXISTS ni limpiarse automáticamente.
7. Comparar SHA256 del SQL con manifest aprobado, cargar `20_data.approved.sql`
   en batch SIN force/reconnect y ejecutar `30_validate.sql`. Exit 0 solo no acredita
   persistencia: exigir conteos exactos del manifest, referencias sin errores y SKU
   aprobados. Un SQL truncado puede retornar 0 y hacer rollback al desconectar.
8. DBA crea cuentas nuevas por canal seguro; aplicar `40_select_grants.sql` con Host
   acotado, partial_revokes=OFF y sin roles. Revisar grants, no passwords. No cambiar
   ese modo global para que el script pase. Un fallo de GRANT puede dejar concesión
   parcial: revisar antes de repetir o reutilizar una cuenta.
9. Sólo después preparar el arranque separado con cuentas SELECT, bloques de ERP y
   mantenimiento; no activar checkout/WG por la preparación de datos.

## Riesgos y validaciones pendientes

- No se probó un motor fuente MySQL 5.5 real ni su esquema/charset/collation/TLS.
  La simulación de exportación usa MySQL 8.0.46. El SQL fuente evita funciones
  posteriores a 5.5, pero esa compatibilidad real sigue pendiente de autorización.
- SELECT sobre MyISAM puede bloquear escritores; varios SELECT/count no ofrecen
  snapshot atómico. Los conteos detectan algunos cambios, no todos. Exportar en
  ventana acordada y revisar contenido/hashes; no afirmar consistencia de snapshot.
- La lista de tablas evita importar entidades personales; no puede demostrar que
  una descripción comercial carezca de datos personales. Hace falta revisión humana.
  HEX no anonimiza. Guardar archivos privados fuera de Git/contexto de build.
- Guards dependen de cliente batch fail-fast y privilegios suficientes del operador
  para observar el inventario; no usar force/SOURCE ni editar guard/COMMIT. No son
  una frontera de seguridad contra un DBA que modifica arbitrariamente el SQL.
- Requiere exclusividad del destino durante la preparación. No se probó una carga
  con escritores ajenos concurrentes: no arrancar backend antes de finalizarla.
- Pendientes arranque completo del backend, drivers/transformers reales, WG GET,
  cobertura/paginación real, React y acceso mayorista. La prueba SQL no los sustituye.
- No se validó un esquema de negocio arbitrario alterado conservando las doce tablas:
  crear desde el DDL aprobado sobre bases vacías y conservar hashes del paquete.

**Conclusión:** herramientas verificadas para el procedimiento descrito con datos
ficticios. La exportación comercial real y la escritura en el MySQL preparado de
Alpine requieren sus autorizaciones posteriores; no se ejecutaron en esta validación.
