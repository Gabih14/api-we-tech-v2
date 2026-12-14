// Bootstrap aislado. No se importa desde src ni modifica el bootstrap productivo.
const fs = require('node:fs');
const safety = require('./safety.cjs');

async function start() {
  safety.assertEnvironment(process.env);
  const confirmation = safety.readAttestation(process.env);
  for (const name of ['WG_API_TOKEN', 'API_TOKEN', 'READ_API_TOKEN', 'CLERK_SECRET_KEY', 'DB_PASSWORD', 'BACK_DB_PASSWORD']) {
    process.env[name] = safety.readSecret(process.env, name);
  }
  // Ningun secreto se pasa por argumentos de comandos o se imprime.
  const mysql = require('mysql2/promise');
  for (const [prefix, key] of [['DB', 'erp'], ['BACK_DB', 'back']]) {
    const connection = await mysql.createConnection({ host: process.env[`${prefix}_HOST`],
      port: Number(process.env[`${prefix}_PORT`]), user: process.env[`${prefix}_USERNAME`],
      password: process.env[`${prefix}_PASSWORD`], database: process.env[`${prefix}_NAME`], connectTimeout: 5000 });
    try {
      const [identities] = await connection.query('SELECT @@hostname AS hostname, @@server_id AS serverId, @@port AS port, DATABASE() AS `database`, CURRENT_USER() AS account');
      safety.assertDatabase(identities[0], confirmation.databases[key], process.env[`${prefix}_HOST`]);
      const [grants] = await connection.query('SHOW GRANTS');
      safety.assertGrants(grants, process.env[`${prefix}_NAME`], key === 'back' && process.env.CATALOGO_AUTH_ME === 'true');
    } finally { await connection.end(); }
  }

  const { NestFactory, Reflector } = require('@nestjs/core');
  const { ConfigService } = require('@nestjs/config');
  // El proyecto usa imports src/...; resolverlos contra el dist de ESTA imagen.
  require('tsconfig-paths').register({ baseUrl: require('node:path').resolve(__dirname, '../../dist'), paths: { 'src/*': ['src/*'] } });
  const { AppModule } = require('../../dist/src/app.module');
  const { ApiTokenGuard } = require('../../dist/src/common/guards/api-token.guard');
  const { HttpErrorFilter } = require('../../dist/src/common/filters/http-exception.filter');
  const { WgApiClient } = require('../../dist/src/erp/wg/wg-api.client');
  const telemetry = { source: 'INSTANCIA_CATALOGO_PRUEBA', flags: safety.FLAGS, upstreamGets: 0,
    upstreamNonGetsBlocked: 0, starts: new Date().toISOString() };
  const telemetryFile = '/evidence/telemetry.json';
  function save() {
    fs.writeFileSync(`${telemetryFile}.tmp`, JSON.stringify(telemetry, null, 2), { mode: 0o600 });
    fs.renameSync(`${telemetryFile}.tmp`, telemetryFile);
  }
  safety.installReadOnlyTransport(WgApiClient.prototype, get => {
    // La URL cambia a REAL en el corte: la confirmacion tambien caduca en ejecucion.
    safety.assertAttestation(confirmation, Date.now());
    if (get) telemetry.upstreamGets++; else telemetry.upstreamNonGetsBlocked++;
    save();
  });

  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  const config = app.get(ConfigService);
  const effective = Object.fromEntries(Object.keys(safety.FLAGS).map(key => [key, config.get(key)]));
  safety.assertEnvironment({ ...process.env, ...effective });
  app.enableShutdownHooks();
  app.enableCors({ origin: 'http://localhost:5174', allowedHeaders: ['Authorization', 'Content-Type'], methods: ['GET', 'OPTIONS'] });
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!safety.allowedRequest(req.method, req.originalUrl || req.url, process.env.CATALOGO_AUTH_ME === 'true')) {
      return res.status(405).json({ code: 'ERR_INSTANCIA_SOLO_CATALOGO' });
    }
    next();
  });
  // Mismos guards reales de API y Clerk/Mayorista del backend. No hay overrides.
  app.useGlobalGuards(new ApiTokenGuard(app.get(Reflector), config));
  app.useGlobalFilters(new HttpErrorFilter());
  await app.listen(3000, '0.0.0.0');
  save();
  console.log(JSON.stringify({ instance: 'wetech_catalogo_prueba', ready: true, flags: effective,
    authMeEnabled: process.env.CATALOGO_AUTH_ME === 'true' }));
}

if (require.main === module) start().catch(() => {
  console.error('Instancia de catalogo bloqueada: revisar confirmacion, copias, permisos y configuracion privada.');
  process.exit(1);
});
