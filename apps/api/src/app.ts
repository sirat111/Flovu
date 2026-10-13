import { fastify, type FastifyInstance } from 'fastify';
import { defaultDeps, type ApiDeps } from './deps.js';
import { authPlugin } from './plugins/auth.js';
import { corsOriginsFromEnv, securityHeadersPlugin } from './plugins/security-headers.js';
import { authRoutes } from './routes/auth.js';
import { businessDayRoutes } from './routes/business-days.js';
import { deviceRoutes } from './routes/devices.js';
import { orderRoutes } from './routes/orders.js';
import { settlementRoutes } from './routes/settlements.js';
import { shiftRoutes } from './routes/shifts.js';

// Baut die App ohne zu lauschen, damit Tests ueber inject() ohne Netz laufen.
// Logger bleibt aus, bis ein Logger ohne Personendaten konfiguriert ist.
//
// Aufbau (AP-026 B4/B5): Sicherheits-Header + enge CORS auf jeder Antwort, Cookie-Handling und der
// Sitzungs-Hook (`request.auth`, nur serverseitig), dann die Routen — offen: `/health`, `/devices`
// (Betreiber-Schluessel), `/auth/*`; geschuetzt (Sitzung noetig): `/orders*`, `/shifts*`,
// `/settlements*`, `/business-days*`. Fehlerantworten tragen nie etwas aus dem Request.
// Erkennt einen von Fastify selbst erzeugten Client-Fehler (4xx mit `statusCode`/`code`) — ohne Cast,
// per schrittweiser Eingrenzung des `unknown`.
function clientError(
  error: unknown,
): { readonly status: number; readonly code: string } | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if (!('statusCode' in error) || typeof error.statusCode !== 'number') return undefined;
  if (error.statusCode < 400 || error.statusCode >= 500) return undefined;
  const code = 'code' in error && typeof error.code === 'string' ? error.code : 'unknown';
  return { status: error.statusCode, code };
}

export interface BuildAppOptions {
  readonly deps?: ApiDeps;
  readonly corsOrigins?: ReadonlySet<string>;
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const deps = options.deps ?? defaultDeps();
  const allowedOrigins = options.corsOrigins ?? corsOriginsFromEnv(process.env.FLUVO_CORS_ORIGINS);
  const app = fastify({ logger: false });

  // Unerwartetes → 500 ohne Details; Fastify-eigene Client-Fehler (Body nicht lesbar, falscher
  // Content-Type …) → ihr Status mit dem Fastify-Fehlercode, aber nie mit Meldung oder Eingabe.
  app.setErrorHandler(async (error: unknown, _request, reply) => {
    const client = clientError(error);
    if (client === undefined) return reply.code(500).send({ error: 'internal_error' });
    return reply.code(client.status).send({ error: 'bad_request', code: client.code });
  });
  // Der Standard-404 wuerde Methode und Pfad zurueckspiegeln.
  app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: 'not_found' }));

  app.register(securityHeadersPlugin, { allowedOrigins });
  app.register(authPlugin, { now: deps.now });

  app.get('/health', async () => ({ ok: true }));
  app.register(deviceRoutes, { deps });
  app.register(authRoutes, { deps });
  app.register(orderRoutes, { deps });
  app.register(shiftRoutes, { deps });
  app.register(settlementRoutes, { deps });
  app.register(businessDayRoutes, { deps });

  return app;
}
